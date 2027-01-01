import { MongoClientClosedError, MongoInvalidArgumentError, MongoServerError, MongoNetworkError, MongoWriteOutcomeUnknownError, DuplicateKeyError, PreconditionFailedError } from '../../errors.js'; // Import MongoDB error classes
// (stray dropIndex removed, now only in class body)
import type { CollectionIndex } from '../collectionIndex';
import { validateExistingIndex } from '../collectionIndex';
import { S3CollectionIndex } from './s3CollectionIndex';
import { bsonJsonCodec } from '../../util/bsonJson';
import type { CandidateLoadDocuments, CollectionStore } from '../';
import type { CandidatePlanMetadata } from '../index';
import type { PlanEstimate } from '../../client/explain.js';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  GetObjectCommandOutput
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { WithId } from '../../types.js';
import { CreateIndexOptions } from '../../types.js';
import { getLogger } from '../../client/logger.js';
import { get } from 'http';
import { FindOptions } from '../../index.js';
import { addContext } from 'clox';
import type { ExplainSink } from '../../client/explain.js';
import { getOperator } from '../../client/search/expr/index.js';
import {
  isRegularExpression,
  matchesRegex,
} from '../../client/search/expr/predicate/regex.js';
import { matchesDocument } from '../../client/search/queryFilter.js';
import { QueryOptimizer } from '../../client/search/queryOptimizer.js';
import { sort } from '../../util/sort.js';
import { createDocumentComparator } from '../../util/sort.js';
import { normalizeSengoId } from '../../util/bsonValue.js';
import { DEFAULT_DOCUMENT_LOAD_CONCURRENCY } from './s3Concurrency.js';
import {
  CancellableIterator,
  toCancellableIterable,
  type CancellableAsyncIterable,
} from '../../util/cancellableIterator.js';
import type { IndexCandidate } from '../collectionIndex.js';
import type { CandidateReadOptions } from '../index.js';
import {
  IteratorDemand,
  type Skippable,
} from '../../util/iteratorDemand.js';
import {
  isIdIndexHint,
  naturalHintDirection,
  normalizeIndexHint,
  resolveIndexHint,
} from '../../client/search/hint.js';

type DocumentLoadResult<T> =
  | { document: WithId<T> | null }
  | { error: unknown }
  | { keysDone: true };

type S3KeyPage = {
  Contents?: { Key?: string }[];
  IsTruncated?: boolean;
  NextContinuationToken?: string;
};

type S3CandidatePlan<T> = {
  analysis: ReturnType<typeof QueryOptimizer.analyze>;
  kind: 'idLookup' | 'indexLookup' | 'scan';
  keys?: string[];
  index?: S3CollectionIndex;
  indexKeyValues?: string[];
  candidates?: Awaited<ReturnType<S3CollectionIndex['findCandidatesForKeys']>>;
  prepared?: ReturnType<S3CollectionIndex['prepareCandidates']>;
  candidateIds?: string[];
  candidateLimit?: number;
  canSkipCandidates?: boolean;
  candidateSkip?: number;
  canUseKeysAsResult?: boolean;
  empty?: boolean;
  streamIndexCandidates?: boolean;
  intersectionSources?: S3AndCandidateSource[];
  logicalSources?: S3ExecutableCandidateTree<T>;
  scanDirection?: 1 | -1;
  indexName?: string;
  sourceIndexes?: string[];
  estimate?: PlanEstimate;
  hintedIndex?: string;
  hintContributed?: boolean;
  hintReason?: string;
};

type S3AndCandidateSource = {
  index: S3CollectionIndex;
  keys: string[];
  estimate: number;
  predicates: Record<string, unknown>;
  effectContext: import('../../client/search/expr/predicate/operator').SelectedIndexEffectContext;
};

type S3CandidateQueryTree =
  | { kind: 'source'; query: Record<string, any> }
  | { kind: 'and' | 'or'; children: S3CandidateQueryTree[] }
  | { kind: 'unrestricted'; reason: string };

type S3ExecutableCandidateTree<T> =
  | { kind: 'source'; plan: S3CandidatePlan<T> }
  | {
      kind: 'and' | 'or';
      children: S3ExecutableCandidateTree<T>[];
      branches: number;
      unrestrictedBranches: number;
    };

class S3KeyIterator extends CancellableIterator<string> {
  private readonly seenTokens = new Set<string>();
  private keys: string[] = [];
  private position = 0;
  private continuationToken?: string;
  private finished = false;
  private activeRequest?: Promise<S3KeyPage>;
  private readonly abortController = new AbortController();

  constructor(
    private readonly loadPage: (
      continuationToken: string | undefined,
      signal: AbortSignal,
    ) => Promise<S3KeyPage>,
  ) {
    super();
  }

  protected async readNext(): Promise<IteratorResult<string>> {
    while (this.position >= this.keys.length && !this.finished) {
      await this.loadNextPage();
    }
    return this.position < this.keys.length
      ? { done: false, value: this.keys[this.position++] }
      : { done: true, value: undefined };
  }

  protected async onCancel(reason: unknown): Promise<void> {
    this.abortController.abort(reason);
    this.keys = [];
    this.position = 0;
    if (this.activeRequest) await Promise.allSettled([this.activeRequest]);
  }

  private async loadNextPage(): Promise<void> {
    const requestedToken = this.continuationToken;
    const request = this.loadPage(
      requestedToken,
      this.abortController.signal,
    );
    this.activeRequest = request;
    try {
      const page = await request;
      this.keys = (page.Contents ?? []).map(object => {
        if (!object.Key) {
          throw new MongoServerError('S3 listing returned an object without a key');
        }
        return object.Key;
      });
      this.position = 0;
      if (!page.IsTruncated) {
        this.finished = true;
        return;
      }
      const next = page.NextContinuationToken;
      if (!next || this.seenTokens.has(next)) {
        throw new MongoServerError(
          'S3 listing returned a missing or repeated continuation token',
        );
      }
      this.seenTokens.add(next);
      this.continuationToken = next;
    } catch (error) {
      if (
        requestedToken !== undefined &&
        error instanceof Error &&
        error.name === 'NoSuchBucket'
      ) {
        throw new MongoServerError(
          'S3 bucket disappeared during a paginated listing',
          { cause: error },
        );
      }
      throw error;
    } finally {
      if (this.activeRequest === request) this.activeRequest = undefined;
    }
  }
}

class S3DocumentIterator<T> extends CancellableIterator<WithId<T>> {
  private readonly keyIterator: AsyncIterator<string>;
  private readonly pending: (Promise<DocumentLoadResult<T>> | undefined)[];
  private head = 0;
  private tail = 0;
  private pendingCount = 0;
  private initialized = false;
  private cancelled = false;
  private keysDone = false;
  private readonly abortController = new AbortController();
  private readonly activeLoads = new Set<Promise<unknown>>();
  private unsubscribeDemand?: () => void;
  private readyDocumentCount = 0;
  private loadedDocumentCount = 0;

  constructor(
    keys: CancellableAsyncIterable<string>,
    concurrency: number,
    private readonly loadDocument: (
      key: string,
      signal: AbortSignal,
    ) => Promise<WithId<T> | null>,
    private readonly refillAfterYield = true,
  ) {
    super([keys]);
    this.keyIterator = this.upstream<string>();
    this.pending = new Array(Math.max(1, concurrency));
  }

  protected async readNext(): Promise<IteratorResult<WithId<T>>> {
    if (!this.initialized) {
      this.initialized = true;
      for (let index = 0; index < this.pending.length; index++) {
        if (!this.loadNext()) break;
      }
    }
    if (
      !this.refillAfterYield &&
      this.pendingCount === 0 &&
      !this.keysDone
    ) {
      for (let index = 0; index < this.pending.length; index++) {
        if (!this.loadNext()) break;
      }
    }

    while (this.pendingCount > 0 && !this.cancelled) {
      const pendingIndex = this.head;
      const result = await this.pending[pendingIndex]!;
      if (this.cancelled) return { done: true, value: undefined };

      this.pending[pendingIndex] = undefined;
      this.head = (this.head + 1) % this.pending.length;
      this.pendingCount--;
      if ('keysDone' in result) {
        this.keysDone = true;
      } else if (this.refillAfterYield) {
        this.loadNext();
      }

      if ('error' in result) throw result.error;
      if ('document' in result && result.document !== null) {
        this.readyDocumentCount--;
        return { done: false, value: result.document };
      }
    }
    return { done: true, value: undefined };
  }

  protected async onCancel(reason: unknown): Promise<void> {
    this.cancelled = true;
    this.unsubscribeDemand?.();
    this.unsubscribeDemand = undefined;
    this.abortController.abort(reason);
    const activeLoads = [...this.activeLoads];
    this.pending.fill(undefined);
    this.pendingCount = 0;
    await Promise.allSettled(activeLoads);
  }

  private loadNext(): boolean {
    if (
      this.cancelled ||
      this.keysDone ||
      this.pendingCount >= this.pending.length
    ) {
      return false;
    }
    const load = this.loadNextDocument().then(result => {
      if ('document' in result && result.document !== null) {
        this.readyDocumentCount++;
      }
      return result;
    });
    this.activeLoads.add(load);
    void load.then(
      () => this.activeLoads.delete(load),
      () => this.activeLoads.delete(load),
    );
    this.pending[this.tail] = load;
    this.tail = (this.tail + 1) % this.pending.length;
    this.pendingCount++;
    return true;
  }

  private async loadNextDocument(): Promise<DocumentLoadResult<T>> {
    try {
      const next = await this.keyIterator.next();
      if (next.done) return { keysDone: true };
      const document = await this.loadDocument(
        next.value,
        this.abortController.signal,
      );
      if (document !== null) this.loadedDocumentCount++;
      return { document };
    } catch (error: any) {
      return error.name === 'NoSuchKey' ? { document: null } : { error };
    }
  }

  public useDemand(demand: IteratorDemand<WithId<T>>): void {
    this.unsubscribeDemand?.();
    this.unsubscribeDemand = demand.subscribe(event => {
      while (
        !this.cancelled &&
        !this.keysDone &&
        this.pendingCount < this.pending.length &&
        this.pendingCount < event.remaining
      ) {
        if (!this.loadNext()) break;
      }
    });
  }

  public override bufferedCount(): number {
    return this.readyDocumentCount;
  }

  public override documentsLoaded(): number {
    return this.loadedDocumentCount;
  }
}

class S3ScanIterator<T> extends CancellableIterator<WithId<T>> {
  private readonly documents: AsyncIterator<WithId<T>>;
  private examined = 0;

  constructor(
    documents: S3DocumentIterator<T>,
    private readonly query: Record<string, any>,
    private readonly demand?: IteratorDemand<WithId<T>>,
    private readonly onDemandSatisfied?: (examined: number) => void,
    private readonly metadata?: CandidatePlanMetadata,
  ) {
    super([documents]);
    this.documents = this.upstream<WithId<T>>();
  }

  public override candidatePlanMetadata(): CandidatePlanMetadata | undefined {
    return this.metadata ?? super.candidatePlanMetadata() as CandidatePlanMetadata | undefined;
  }

  protected async readNext(): Promise<IteratorResult<WithId<T>>> {
    while (true) {
      const next = await this.documents.next();
      if (next.done) return next;
      this.examined++;
      if (this.demand) {
        const item = this.demand.item(next.value) as Skippable<WithId<T>>;
        if (!matchesDocument(next.value, this.query)) {
          item.skip();
          continue;
        }
        await item.accept();
        if (this.demand.remaining === 0) {
          this.onDemandSatisfied?.(this.examined);
        }
      }
      return next;
    }
  }
}

class S3IndexCandidateKeyIterator extends CancellableIterator<string> {
  private readonly entries: AsyncGenerator<IndexCandidate>;
  private readonly seen = new Set<string>();
  private skipped = 0;
  private candidateCount = 0;
  private uniqueAdded = 0;

  constructor(
    private readonly index: S3CollectionIndex,
    keys: string[],
    private readonly skip: number,
    private readonly id2key: (id: string) => string,
    sink?: ExplainSink,
    readOptions?: CandidateReadOptions,
  ) {
    super();
    const owner = this;
    this.entries = (async function* () {
      for (const key of keys) {
        owner.candidateCount = 0;
        owner.uniqueAdded = 0;
        for await (const candidate of index.iterateCandidatesForKeys(
          [key],
          sink,
          readOptions,
        )) {
          owner.candidateCount++;
          yield candidate;
        }
        sink?.onIndexEntriesRead(
          index.name,
          1,
          owner.candidateCount,
          owner.uniqueAdded,
        );
      }
    })();
  }

  protected async readNext(): Promise<IteratorResult<string>> {
    while (true) {
      const next = await this.entries.next();
      if (next.done) return { done: true, value: undefined };
      const id = next.value.id;
      if (this.seen.has(id)) continue;
      this.seen.add(id);
      this.uniqueAdded++;
      if (this.skipped++ < this.skip) continue;
      return { done: false, value: this.id2key(id) };
    }
  }

  protected async onCancel(): Promise<void> {
    await this.entries.return(undefined);
  }
}

class S3AndCandidateKeyIterator extends CancellableIterator<string> {
  private readonly abortController = new AbortController();
  private activeEntries?: AsyncGenerator<IndexCandidate>;
  private prepared = false;
  private restrictions: Set<string>[] = [];
  private readonly seen = new Set<string>();
  private seedCandidateCount = 0;
  private seed?: S3AndCandidateSource;
  private seedKeysRead = false;

  constructor(
    private readonly sources: S3AndCandidateSource[],
    private readonly id2key: (id: string) => string,
    private readonly sink?: ExplainSink,
    readOptions?: CandidateReadOptions,
  ) {
    super();
    this.readOptions = readOptions;
  }

  private readonly readOptions?: CandidateReadOptions;

  protected async readNext(): Promise<IteratorResult<string>> {
    if (!this.prepared) {
      await this.prepareRestrictions();
      this.prepared = true;
    }
    while (this.activeEntries) {
      const next = await this.activeEntries.next();
      if (next.done) {
        this.finishSeedRead();
        return next;
      }
      this.seedCandidateCount++;
      const id = next.value.id;
      if (
        this.seen.has(id) ||
        !this.restrictions.every(ids => ids.has(id))
      ) {
        continue;
      }
      this.seen.add(id);
      return { done: false, value: this.id2key(id) };
    }
    return { done: true, value: undefined };
  }

  protected async onCancel(): Promise<void> {
    this.abortController.abort();
    const active = this.activeEntries;
    this.activeEntries = undefined;
    if (active) await active.return(undefined);
    this.restrictions = [];
  }

  private async prepareRestrictions(): Promise<void> {
    const [seed, ...restrictions] = this.sources;
    this.seed = seed;
    for (const source of restrictions) {
      if (this.abortController.signal.aborted) return;
      const ids = new Set<string>();
      let candidateCount = 0;
      const entries = source.index.iterateCandidatesForKeys(
        source.keys,
        this.sink,
        {
          ...this.readOptions,
          abortSignal: this.abortController.signal,
        },
      );
      this.activeEntries = entries;
      for await (const candidate of entries) {
        if (this.abortController.signal.aborted) return;
        candidateCount++;
        ids.add(candidate.id);
      }
      if (this.activeEntries === entries) this.activeEntries = undefined;
      this.sink?.onIndexEntriesRead(
        source.index.name,
        source.keys.length,
        candidateCount,
        ids.size,
      );
      this.restrictions.push(ids);
      if (ids.size === 0) {
        this.activeEntries = undefined;
        return;
      }
    }
    this.activeEntries = seed.index.iterateCandidatesForKeys(
      seed.keys,
      this.sink,
      {
        ...this.readOptions,
        abortSignal: this.abortController.signal,
      },
    );
  }

  private finishSeedRead(): void {
    if (this.seedKeysRead || !this.seed) return;
    this.seedKeysRead = true;
    this.activeEntries = undefined;
    this.sink?.onIndexEntriesRead(
      this.seed.index.name,
      this.seed.keys.length,
      this.seedCandidateCount,
      this.seedCandidateCount,
    );
  }
}

class S3LogicalCandidateKeyIterator extends CancellableIterator<string> {
  private readonly abortController = new AbortController();
  private readonly entries: AsyncGenerator<string, void, unknown>;

  constructor(
    load: (signal: AbortSignal) => AsyncGenerator<string, void, unknown>,
    private readonly id2key: (id: string) => string,
  ) {
    super();
    this.entries = load(this.abortController.signal);
  }

  protected async readNext(): Promise<IteratorResult<string>> {
    const next = await this.entries.next();
    return next.done
      ? next
      : { done: false, value: this.id2key(next.value) };
  }

  protected async onCancel(): Promise<void> {
    this.abortController.abort();
    await this.entries.return(undefined);
  }
}

type S3OrderedHead<T> = {
  source: AsyncIterator<string>;
  document: WithId<T>;
};

class S3OrderedDocumentIterator<T> extends CancellableIterator<WithId<T>> {
  private readonly sourceIterators: AsyncIterator<string>[];
  private heads: S3OrderedHead<T>[] = [];
  private pendingHead?: S3OrderedHead<T>;
  private initialized = false;
  private readonly seen = new Set<string>();
  private readonly compare: (left: WithId<T>, right: WithId<T>) => number;
  private readonly abortController = new AbortController();
  private readonly activeLoads = new Set<Promise<WithId<T> | null>>();
  private readonly loadedDocuments =
    new Map<string, Promise<WithId<T> | null>>();
  private readonly countedLoads = new Set<string>();
  private loaded = 0;

  constructor(
    private readonly sources: CancellableAsyncIterable<string>[],
    private readonly query: Record<string, any>,
    sortSpec: NonNullable<FindOptions['sort']>,
    private readonly loadDocument: (
      key: string,
      signal: AbortSignal,
    ) => Promise<WithId<T> | null>,
  ) {
    super(sources);
    this.sourceIterators = sources.map(source =>
      source[Symbol.asyncIterator]()
    );
    this.compare = createDocumentComparator(sortSpec);
  }

  public override documentsLoaded(): number {
    return this.loaded;
  }

  public override bufferedCount(): number {
    return this.heads.length + (this.pendingHead ? 1 : 0);
  }

  protected async readNext(): Promise<IteratorResult<WithId<T>>> {
    await this.refillPending();
    if (!this.initialized) {
      this.initialized = true;
      const heads = await Promise.all(this.sourceIterators.map(source =>
        this.advance(source)
      ));
      for (const head of heads) {
        if (head) this.pushHead(head);
      }
    }

    if (this.heads.length === 0) {
      return { done: true, value: undefined };
    }
    const head = this.popHead()!;
    const id = String(head.document._id);
    this.pendingHead = head;
    if (!this.seen.has(id)) {
      this.seen.add(id);
      return { done: false, value: head.document };
    }
    await this.refillPending();
    return this.readNext();
  }

  protected async onCancel(reason: unknown): Promise<void> {
    this.abortController.abort(reason);
    this.heads = [];
    this.pendingHead = undefined;
    await Promise.allSettled([...this.activeLoads]);
  }

  private async refillPending(): Promise<void> {
    const pending = this.pendingHead;
    this.pendingHead = undefined;
    if (!pending) return;
    const replacement = await this.advance(pending.source);
    if (replacement) this.pushHead(replacement);
  }

  private async advance(
    source: AsyncIterator<string>,
  ): Promise<S3OrderedHead<T> | undefined> {
    while (!this.abortController.signal.aborted) {
      const next = await source.next();
      if (next.done) return undefined;
      let load = this.loadedDocuments.get(next.value);
      if (!load) {
        load = this.loadDocument(next.value, this.abortController.signal);
        this.loadedDocuments.set(next.value, load);
        this.activeLoads.add(load);
      }
      let document: WithId<T> | null;
      try {
        document = await load;
      } finally {
        this.activeLoads.delete(load);
      }
      if (document) {
        if (!this.countedLoads.has(next.value)) {
          this.countedLoads.add(next.value);
          this.loaded++;
        }
        if (
          !matchesDocument(document, this.query) ||
          this.seen.has(String(document._id))
        ) {
          continue;
        }
        return { source, document };
      }
    }
    return undefined;
  }

  private pushHead(head: S3OrderedHead<T>): void {
    this.heads.push(head);
    let index = this.heads.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (
        this.compare(
          this.heads[parent].document,
          this.heads[index].document,
        ) <= 0
      ) {
        break;
      }
      [this.heads[parent], this.heads[index]] =
        [this.heads[index], this.heads[parent]];
      index = parent;
    }
  }

  private popHead(): S3OrderedHead<T> | undefined {
    const first = this.heads[0];
    const last = this.heads.pop();
    if (!first || !last || this.heads.length === 0) return first;
    this.heads[0] = last;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      if (left >= this.heads.length) break;
      const right = left + 1;
      const child = right < this.heads.length &&
        this.compare(
          this.heads[right].document,
          this.heads[left].document,
        ) < 0
          ? right
          : left;
      if (
        this.compare(
          this.heads[index].document,
          this.heads[child].document,
        ) <= 0
      ) {
        break;
      }
      [this.heads[index], this.heads[child]] =
        [this.heads[child], this.heads[index]];
      index = child;
    }
    return first;
  }

}

export interface S3CollectionStoreOptions {
  region?: string;
  documentLoadConcurrency?: number;
  credentials?: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
  };
  // Optional request handler (e.g. a NodeHttpHandler) to allow reusing the same
  // connection pool / agent across multiple S3Client instances. If not
  // provided, no special handler will be set here — callers (for example
  // `S3Store`) may create and provide a shared handler to apply across
  // all collections.
  requestHandler?: any;
}

export class S3CollectionStore<T> implements CollectionStore<T> {
  private s3: S3Client;
  // Keep a reference to the request handler used so tests and callers can
  // verify reuse without depending on AWS SDK internals.
  private requestHandler?: any;
  private bucket: string;
  private collection: string;
  private closed = false;
  private loadedIndexes: Map<string, S3CollectionIndex> = new Map();
  private indexesLoaded: boolean = false;
  private idOrderingUnsafe?: boolean;
  private readonly documentEtags = new WeakMap<object, string>();
  private readonly documentLoadConcurrency: number;

  constructor(collection: string, bucket: string, opts?: S3CollectionStoreOptions) {
    this.bucket = bucket;
    this.collection = collection;
    const s3Config: any = {
      ...(opts?.region ? { region: opts.region } : {}),
      ...(opts?.credentials ? { credentials: opts.credentials } : {}),
    };

    if (opts?.requestHandler) {
      s3Config.requestHandler = opts.requestHandler;
      this.requestHandler = opts.requestHandler;
    }

    const concurrency = opts?.documentLoadConcurrency ?? DEFAULT_DOCUMENT_LOAD_CONCURRENCY;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new MongoInvalidArgumentError('documentLoadConcurrency must be a positive integer');
    }
    this.documentLoadConcurrency = concurrency;
    this.s3 = new S3Client(s3Config);
  }

  async getIndexes(): Promise<Map<string, CollectionIndex>> {
    await this.ensureIndexesLoaded();
    return Promise.resolve(this.loadedIndexes) as Promise<Map<string, CollectionIndex>>;
  }

  async getIdOrderingUnsafe(): Promise<boolean | undefined> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    await this.ensureIndexesLoaded();
    return this.idOrderingUnsafe;
  }

  async estimatedDocumentCount(): Promise<number> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');

    try {
      let count = 0;
      let continuationToken: string | undefined;
      const seenTokens = new Set<string>();

      do {
        const response = await this.s3.send(new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: `${this.collection}/data/`,
          MaxKeys: 1000,
          ...(continuationToken !== undefined
            ? { ContinuationToken: continuationToken }
            : {}),
        }));
        count += response.KeyCount ?? response.Contents?.length ?? 0;

        if (!response.IsTruncated) break;
        const next = response.NextContinuationToken;
        if (!next || seenTokens.has(next)) {
          throw new MongoServerError(
            'S3 listing returned a missing or repeated continuation token',
          );
        }
        seenTokens.add(next);
        continuationToken = next;
      } while (true);

      return count;
    } catch (error: any) {
      if (error?.name === 'NoSuchBucket') return 0;
      if (
        error?.name === 'TimeoutError'
        || error?.name === 'NetworkingError'
        || /network|timeout|etimedout|econnrefused/i.test(error?.message ?? '')
      ) {
        throw new MongoNetworkError(error.message || 'Network error');
      }
      throw error;
    }
  }

  async setIdOrderingUnsafe(unsafe: boolean): Promise<void> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    await this.ensureIndexesLoaded();
    const args = {
      Bucket: this.bucket,
      Key: `${this.collection}/indices/_id_.json`,
      Body: JSON.stringify({ name: '_id_', keys: [{ field: '_id', order: 1 }], idOrderingUnsafe: unsafe }),
      ContentType: 'application/json',
    };
    getLogger().debug('Updating _id index metadata in S3', { command: 'putObject', args });
    await this.s3.send(new PutObjectCommand(args));
    this.idOrderingUnsafe = unsafe;
  }

  async dropIndex(name: string): Promise<void> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    if (name === '_id_') throw new MongoInvalidArgumentError('Cannot drop the _id index');
    await this.ensureIndexesLoaded();
    const prefix = `${this.collection}/indices/${name}/`;
    const entryKeys = await this.listObjectKeys(prefix);
    // Delete index metadata file
    const metaKey = `${this.collection}/indices/${name}.json`;
    const args1 = {
      Bucket: this.bucket,
      Key: metaKey,
    };
    getLogger().debug(`Deleting index metadata from S3`, { command: "deleteObject", args: args1 });
    await this.s3.send(new DeleteObjectCommand(args1));
    // List and delete all entry files under the index prefix
    for (const key of entryKeys) {
      const args = { Bucket: this.bucket, Key: key };
      getLogger().debug(`Deleting index entry from S3`, { command: "deleteObject", args });
      await this.s3.send(new DeleteObjectCommand(args));
    }
    // Remove from loadedIndexes
    this.loadedIndexes.delete(name);
  }

  isClosed() {
    return this.closed;
  }

  private async ensureIndexesLoaded() {
    if (!this.indexesLoaded) {
      await this.loadIndexes();
      this.indexesLoaded = true;
    }
  }

  private iterateObjectKeys(
    prefix: string,
    delimiter?: string,
  ): CancellableAsyncIterable<string> {
    return new S3KeyIterator(async (continuationToken, signal) => {
      const args = {
        Bucket: this.bucket,
        Prefix: prefix,
        ...(delimiter !== undefined ? { Delimiter: delimiter } : {}),
        ...(continuationToken !== undefined
          ? { ContinuationToken: continuationToken }
          : {}),
      };
      getLogger().debug('Listing objects from S3', {
        command: 'listObjectsV2',
        args,
      });
      return this.s3.send(
        new ListObjectsV2Command(args),
        { abortSignal: signal },
      );
    });
  }

  private async listObjectKeys(prefix: string, delimiter?: string): Promise<string[]> {
    const keys: string[] = [];
    for await (const key of this.iterateObjectKeys(prefix, delimiter)) {
      keys.push(key);
    }
    return keys;
  }

  /**
   * Deletes a document by _id from S3.
   * @param id Document _id
   */
  async deleteOne(doc: WithId<T>): Promise<void> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    if (doc._id === undefined) throw new MongoInvalidArgumentError('deleteOne requires _id');
    const key = this.id2key(doc._id);
    const args = {
      Bucket: this.bucket,
      Key: key,
    };
    getLogger().debug(`Deleting document from S3`, { command: "deleteObject", args });
    await this.s3.send(new DeleteObjectCommand(args)).catch(err => {
      if (err.name === 'NoSuchKey') {
        // Document not found, no action needed
      } else {
        throw err;
      }
    });
  }

  private id2key(id: any) {
    return `${this.collection}/data/${normalizeSengoId(id)}.json`;
  }

  /**
   * Find the best matching index for the query.
   * Uses the index scoring logic from the base class.
   * Prefers indexes that match both query fields and sort fields.
   */
  private findBestIndex(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    allowSortOnly = true,
    hintedIndex?: S3CollectionIndex,
  ): S3CollectionIndex | undefined {
    const candidates = [...this.loadedIndexes.values()].map(index => {
      const score = index.scoreForQuery(
        query,
        options,
        undefined,
        allowSortOnly,
      );
      return {
        index,
        score,
        estimate: this.estimateIndexPlan(index, query),
        exactWindow: score >= 10,
        hinted: index === hintedIndex,
      };
    });
    const eligible = candidates.filter(candidate => candidate.score > 0);
    if (eligible.length === 0) {
      for (const candidate of candidates) {
        sink?.onPlanEstimate(
          candidate.index.name,
          candidate.estimate,
          false,
          {
            reason: 'noUsableIndexKeysFromQuery',
            note: 'index cannot safely restrict the query',
          },
        );
      }
      return undefined;
    }

    const allStatsAvailable = eligible.length > 1 &&
      eligible.every(candidate =>
        candidate.estimate?.documentGets !== undefined
      );
    eligible.sort((left, right) => {
      if (left.exactWindow !== right.exactWindow) {
        return left.exactWindow ? -1 : 1;
      }
      if (left.hinted !== right.hinted) return left.hinted ? -1 : 1;
      if (allStatsAvailable) {
        const costDifference = this.comparePlanEstimates(
          left.estimate!,
          right.estimate!,
        );
        if (costDifference !== 0) return costDifference;
      }
      if (left.score !== right.score) return right.score - left.score;
      return this.compareIndexNames(left.index.name, right.index.name);
    });

    const winner = eligible[0].index;
    for (const candidate of candidates) {
      const accepted = candidate.index === winner;
      sink?.onPlanEstimate(
        candidate.index.name,
        candidate.estimate,
        accepted,
        accepted ? {
          hinted: candidate.hinted,
          contributed: candidate.hinted,
          note: candidate.hinted
            ? 'hinted index anchored safe source selection'
            : allStatsAvailable
              ? 'selected by estimated S3 cost'
              : 'selected deterministically from safe index candidates',
        } : {
          reason: candidate.score === 0
            ? 'noUsableIndexKeysFromQuery'
            : 'scoreLowerThanWinner',
          note: candidate.score === 0
            ? 'index cannot safely restrict the query'
            : 'safe candidate ranked below the winning plan',
        },
      );
    }
    return winner;
  }

  private estimateIndexPlan(
    index: S3CollectionIndex,
    query: Record<string, any>,
  ): PlanEstimate | undefined {
    const stats = index.stats;
    if (!stats || stats.entryCount === 0) return undefined;
    if (!index.canSatisfyQuery(query) || index.usesKeyEnumeration(query)) {
      return undefined;
    }
    const keys = index.findKeysForQuery(query);
    const averageMemberships =
      stats.membershipCount / stats.entryCount;
    const averageEntryBytes =
      stats.totalEntryBytes / stats.entryCount;
    const candidateIds = keys.length * averageMemberships;
    return {
      candidateIds,
      documentGets: candidateIds,
      indexEntryReads: keys.length,
      listOperations: 0,
      indexBytes: keys.length * averageEntryBytes,
    };
  }

  private comparePlanEstimates(
    left: PlanEstimate,
    right: PlanEstimate,
  ): number {
    const leftDocuments = left.documentGets ?? Number.POSITIVE_INFINITY;
    const rightDocuments = right.documentGets ?? Number.POSITIVE_INFINITY;
    if (leftDocuments !== rightDocuments) {
      return leftDocuments - rightDocuments;
    }
    if (left.indexEntryReads !== right.indexEntryReads) {
      return left.indexEntryReads - right.indexEntryReads;
    }
    if (left.listOperations !== right.listOperations) {
      return left.listOperations - right.listOperations;
    }
    return left.indexBytes - right.indexBytes;
  }

  private compareIndexNames(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
  }

  private hintCanSafelyContribute(
    index: S3CollectionIndex,
    query: Readonly<Record<string, any>>,
    options?: FindOptions,
  ): boolean {
    if (index.canSatisfyQuery(query)) return true;
    void options;
    return index.unique && index.hasCompleteDocumentCoverage();
  }

  private async selectCandidatePlan(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    readOptions?: import('../index').CandidateReadOptions,
  ): Promise<S3CandidatePlan<T>> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    const analysis = QueryOptimizer.analyze(query);
    const queryForIndex = analysis.indexQuery;
    const normalizedHint = normalizeIndexHint(options?.hint);
    const naturalDirection = naturalHintDirection(normalizedHint);
    let hintedIndex: S3CollectionIndex | undefined;
    if (normalizedHint !== undefined) {
      if (naturalDirection) {
        sink?.onPlanWinner(
          'COLLECTION_SCAN',
          undefined,
          `Forced natural scan direction ${naturalDirection}`,
        );
        return { analysis, kind: 'scan' };
      }
      if (isIdIndexHint(normalizedHint)) {
        await this.ensureIndexesLoaded();
        if (analysis.idLookup?.kind === 'values') {
          const keys = [...new Set(
            analysis.idLookup.values.map(value => this.id2key(value)),
          )];
          sink?.onPlanWinner('ID_LOOKUP', '_id_', undefined, undefined, {
            sourceIndexes: ['_id_'],
            hintedIndex: '_id_',
            hintContributed: true,
          });
          sink?.onPlanEstimate(
            '_id_',
            {
              candidateIds: keys.length,
              documentGets: keys.length,
              indexEntryReads: 0,
              listOperations: 0,
              indexBytes: 0,
            },
            true,
            {
              hinted: true,
              contributed: true,
              note: 'hinted _id lookup uses direct object keys',
            },
          );
          sink?.onIndexPredicates({ _id: queryForIndex._id });
          return {
            analysis,
            kind: 'idLookup',
            keys,
            hintedIndex: '_id_',
            hintContributed: true,
          };
        }
        const idSortDirection = options?.sort?._id;
        if (idSortDirection !== undefined) {
          const direction = idSortDirection === -1 ? -1 : 1;
          sink?.onPlanWinner('INDEX_LOOKUP', '_id_', undefined, undefined, {
            sourceIndexes: ['_id_'],
            hintedIndex: '_id_',
            hintContributed: true,
          });
          sink?.onPlanEstimate(
            '_id_',
            undefined,
            true,
            {
              hinted: true,
              contributed: true,
              note: 'hinted _id order uses data-key scanning',
            },
          );
          return {
            analysis,
            kind: 'scan',
            scanDirection: direction,
            indexName: '_id_',
            sourceIndexes: ['_id_'],
            hintedIndex: '_id_',
            hintContributed: true,
          };
        }
      } else {
        await this.ensureIndexesLoaded();
        hintedIndex = resolveIndexHint(normalizedHint, this.loadedIndexes);
      }
    }
    const hintedIndexName = hintedIndex?.name ??
      (normalizedHint && isIdIndexHint(normalizedHint) ? '_id_' : undefined);
    const hintedIndexWasSafe = hintedIndex !== undefined &&
      this.hintCanSafelyContribute(hintedIndex, queryForIndex, options);
    const hintedIndexNonContributionReason = hintedIndexName
      ? hintedIndexWasSafe
        ? 'hinted index deferred to a higher-priority exact-window plan'
        : 'hinted index could not safely restrict this query'
      : undefined;
    if (hintedIndexName === '_id_') {
      sink?.onPlanEstimate(
        '_id_',
        undefined,
        false,
        {
          reason: 'noUsableIndexKeysFromQuery',
          note: hintedIndexNonContributionReason,
          hinted: true,
          contributed: false,
        },
      );
    }
    if (!hintedIndex && analysis.idLookup?.kind === 'values') {
      const keys = [...new Set(
        analysis.idLookup.values.map(value => this.id2key(value)),
      )];
      sink?.onPlanWinner('ID_LOOKUP');
      sink?.onIndexPredicates({ _id: queryForIndex._id });
      return { analysis, kind: 'idLookup', keys };
    }
    if (!hintedIndex && analysis.idLookup?.kind === 'regex') {
      const idRegex = analysis.idLookup.operand;
      const prefix = `${this.collection}/data/`;
      const dataKeys = await this.listObjectKeys(prefix);
      const keys = dataKeys.filter(key =>
        matchesRegex(
          key.slice(prefix.length, -'.json'.length),
          idRegex,
        )
      );
      const idHint = hintedIndexName === '_id_';
      sink?.onPlanWinner(
        'ID_LOOKUP',
        idHint ? '_id_' : undefined,
        undefined,
        undefined,
        {
          sourceIndexes: ['_id_'],
          hintedIndex: hintedIndexName,
          hintContributed: idHint,
          hintReason: hintedIndexName && !idHint
            ? hintedIndexNonContributionReason
            : undefined,
        },
      );
      if (idHint) {
        sink?.onPlanEstimate(
          '_id_',
          undefined,
          true,
          {
            hinted: true,
            contributed: true,
            note: 'hinted _id regex uses a data-key listing',
          },
        );
      }
      sink?.onIndexPredicates({ _id: queryForIndex._id });
      return {
        analysis,
        kind: 'idLookup',
        keys,
        sourceIndexes: ['_id_'],
        hintedIndex: hintedIndexName,
        hintContributed: idHint,
      };
    }

    await this.ensureIndexesLoaded();
    if (this.containsOr(query)) {
      const candidateTree = this.buildCandidateQueryTree(query);
      const classifiedTree = this.classifyCandidateQueryTree(
        candidateTree,
        hintedIndex,
        options,
      );
      const legacyIndex = this.findBestIndex(
        queryForIndex,
        options,
        undefined,
        !analysis.hasResidual,
        hintedIndex,
      );
      const preserveLegacyPlan = legacyIndex !== undefined && (
        this.hasFullyIndexableOr(query) ||
        (
          this.hasUnrestrictedOr(classifiedTree) &&
          (
            options?.limit !== undefined ||
            Object.keys(options?.sort ?? {}).length > 0
          )
        )
      );
      const logical = preserveLegacyPlan
        ? undefined
        : await this.buildExecutableCandidateTree(
            classifiedTree,
            sink,
            readOptions,
            options,
          );
      if (logical) {
        const sourceIndexes = this.logicalSourceIndexes(logical);
        const hintedContributed = hintedIndex !== undefined &&
          sourceIndexes.includes(hintedIndex.name);
        const hintReason = hintedIndexName && !hintedContributed
          ? 'hinted index could not safely restrict any OR branch'
          : undefined;
        sink?.onPlanWinner(
          'INDEX_LOOKUP',
          sourceIndexes[0],
          undefined,
          sourceIndexes.length === 1
            ? this.loadedIndexes.get(sourceIndexes[0])?.stats
            : undefined,
          {
            sourceIndexes,
            hintedIndex: hintedIndexName,
            hintContributed: hintedContributed,
            hintReason,
          },
        );
        return {
          analysis,
          kind: 'indexLookup',
          index: sourceIndexes.length > 0
            ? this.loadedIndexes.get(sourceIndexes[0]) as S3CollectionIndex
            : undefined,
          logicalSources: logical,
          streamIndexCandidates: true,
          canUseKeysAsResult: false,
          sourceIndexes,
          estimate: this.estimateCandidateTree(logical),
          hintedIndex: hintedIndexName,
          hintContributed: hintedContributed,
          hintReason,
        };
      }
      if (!preserveLegacyPlan) {
        sink?.onCandidateComposition({
          operation: 'unrestricted',
          source: 'branch',
          branches: 1,
          unrestrictedBranches: 1,
          inputCandidateIds: [],
          candidateIds: undefined,
          sourceIndexes: [],
        });
        sink?.onPlanWinner(
          'COLLECTION_SCAN',
          undefined,
          'OR contains an unrestricted branch and has no safe common candidate restriction',
          undefined,
          {
            sourceIndexes: [],
            hintedIndex: hintedIndexName,
            hintContributed: false,
            hintReason: hintedIndexName
              ? 'hinted index could not safely restrict every OR branch'
              : undefined,
          },
        );
        return {
          analysis,
          kind: 'scan',
          sourceIndexes: [],
          hintedIndex: hintedIndexName,
          hintContributed: false,
          hintReason: hintedIndexName
            ? 'hinted index could not safely restrict every OR branch'
            : undefined,
        };
      }
    }

    const hintCanContribute = hintedIndex !== undefined &&
      this.hintCanSafelyContribute(
        hintedIndex,
        queryForIndex,
        options,
      );
    const rankedIndex = this.findBestIndex(
      queryForIndex,
      options,
      sink,
      !analysis.hasResidual,
      hintedIndex,
    );
    const rankedIndexHasExactWindow = rankedIndex !== undefined &&
      rankedIndex.scoreForQuery(
        queryForIndex,
        options,
        undefined,
        !analysis.hasResidual,
      ) >= 10;
    const index = hintCanContribute
      ? hintedIndex?.canSatisfyQuery(queryForIndex)
        ? rankedIndex
        : rankedIndexHasExactWindow
          ? rankedIndex
          : hintedIndex
      : rankedIndex;
    if (
      index !== undefined &&
      index === hintedIndex &&
      !index.canSatisfyQuery(queryForIndex)
    ) {
      sink?.onPlanEstimate(
        index.name,
        undefined,
        true,
        {
          hinted: true,
          contributed: true,
          note: 'hinted complete unique index contributes a safe full source',
        },
      );
    }
    addContext('index', index ? index.name : 'none');
    if (!index) {
      sink?.onPlanWinner(
        'COLLECTION_SCAN',
        undefined,
        'No usable index for query',
        undefined,
        {
          sourceIndexes: [],
          hintedIndex: hintedIndexName,
          hintContributed: false,
          hintReason: hintedIndexName
            ? hintedIndexNonContributionReason
            : undefined,
        },
      );
      return {
        analysis,
        kind: 'scan',
        sourceIndexes: [],
        hintedIndex: hintedIndexName,
        hintContributed: false,
        hintReason: hintedIndexName
          ? hintedIndexNonContributionReason
          : undefined,
      };
    }

    const intersectionSources = await this.selectAndCandidateSources(
          analysis.mandatoryIndexQuery,
          index,
          options,
          sink,
          hintCanContribute ? hintedIndex : undefined,
        );
    if (intersectionSources.length > 1) {
      const seed = intersectionSources[0];
      const sourceIndexes = intersectionSources.map(source =>
        source.index.name
      );
      const estimate = this.composeEstimates(
        intersectionSources.map(source => {
          const averageMemberships =
            source.index.stats &&
            source.index.stats.entryCount > 0
              ? source.index.stats.membershipCount /
                source.index.stats.entryCount
              : Number.POSITIVE_INFINITY;
          const candidateIds = source.keys.length * averageMemberships;
          const averageBytes =
            source.index.stats &&
            source.index.stats.entryCount > 0
              ? source.index.stats.totalEntryBytes /
                source.index.stats.entryCount
              : 0;
          return {
            candidateIds: Number.isFinite(candidateIds)
              ? candidateIds
              : undefined,
            documentGets: Number.isFinite(candidateIds)
              ? candidateIds
              : undefined,
            indexEntryReads: source.keys.length,
            listOperations: 0,
            indexBytes: source.keys.length * averageBytes,
          };
        }),
        'intersection',
      );
      const hintContributed = hintedIndex !== undefined &&
        sourceIndexes.includes(hintedIndex.name);
      sink?.onPlanWinner(
        'INDEX_LOOKUP',
        seed.index.name,
        undefined,
        seed.index.stats,
        {
          sourceIndexes,
          estimate,
          hintedIndex: hintedIndexName,
          hintContributed,
          hintReason: hintedIndexName && !hintContributed
            ? hintedIndexNonContributionReason
            : undefined,
        },
      );
      for (const source of intersectionSources) {
        sink?.onIndexPredicates(
          source.predicates,
          source.effectContext,
        );
      }
      return {
        analysis,
        kind: 'indexLookup',
        index: seed.index,
        intersectionSources,
        candidateLimit: options?.limit !== undefined && options.limit > 0
          ? options.limit
          : options?.limit,
        canUseKeysAsResult: !analysis.hasResidual &&
          this.hasExactIntersectionProof(
            analysis.original,
            intersectionSources,
          ),
        streamIndexCandidates: true,
        sourceIndexes,
        estimate,
        hintedIndex: hintedIndexName,
        hintContributed,
        hintReason: hintedIndexName && !hintContributed
          ? hintedIndexNonContributionReason
          : undefined,
      };
    }

    const indexLookupStartedAtMs = Date.now();
    const indexKeyValues = await index.findKeysForQueryAsync(
      queryForIndex,
      sink,
      options,
    );
    if (indexKeyValues.length === 0 && index.usesKeyEnumeration(queryForIndex)) {
      sink?.onIndexKeys(index.name, 0);
      sink?.onIndexEntriesRead(index.name, 0, 0, 0);
      sink?.onPlanWinner(
        'INDEX_LOOKUP',
        index.name,
        undefined,
        index.stats,
        {
          sourceIndexes: [index.name],
          hintedIndex: hintedIndexName,
          hintContributed: hintedIndex === index,
          hintReason: hintedIndexName && hintedIndex !== index
            ? hintedIndexNonContributionReason
            : undefined,
        },
      );
      sink?.onIndexPredicates(
        index.appliedPredicates(queryForIndex, false),
        index.selectedIndexEffectContext([], false),
      );
      return {
        analysis,
        kind: 'indexLookup',
        index,
        empty: true,
        sourceIndexes: [index.name],
        hintedIndex: hintedIndexName,
        hintContributed: hintedIndex === index,
      };
    }
    if (indexKeyValues.length === 0) {
      sink?.onPlanWinner(
        'COLLECTION_SCAN',
        undefined,
        'No usable index for query',
        undefined,
        {
          sourceIndexes: [],
          hintedIndex: hintedIndexName,
          hintContributed: false,
          hintReason: hintedIndexName
            ? hintedIndexNonContributionReason
            : undefined,
        },
      );
      return {
        analysis,
        kind: 'scan',
        sourceIndexes: [],
        hintedIndex: hintedIndexName,
        hintContributed: false,
      };
    }

    const sortFields = Object.keys(options?.sort ?? {});
    const sortedSingleIndex = index.keys.length === 1 &&
      sortFields.length === 1 &&
      sortFields[0] === index.keys[0].field &&
      !index.finalFieldUnsafe;
    const streamIndexCandidates = readOptions?.streamIndexCandidates === true &&
      (
        (
          sortFields.length === 0 &&
          (
            index.keys.length === 1 ||
            queryForIndex[index.keys[index.keys.length - 1].field] === undefined
          )
        ) ||
        sortedSingleIndex
      );
    if (streamIndexCandidates) {
      const finalFieldFiltered = false;
      const candidateSkip = options?.skip ?? 0;
      const canSkipCandidates = candidateSkip > 0 &&
        !analysis.hasResidual &&
        QueryOptimizer.hasExactIndexProof(
          queryForIndex,
          index.appliedPredicates(queryForIndex, finalFieldFiltered),
          index.selectedIndexEffectContext(
            indexKeyValues,
            finalFieldFiltered,
          ),
        );
      if (canSkipCandidates && options) options.skip = 0;
      const estimate = this.estimateIndexPlan(index, queryForIndex);
      const hintContributed = hintedIndex === index;
      sink?.onPlanWinner(
        'INDEX_LOOKUP',
        index.name,
        undefined,
        index.stats,
        {
          sourceIndexes: [index.name],
          estimate,
          hintedIndex: hintedIndexName,
          hintContributed,
          hintReason: hintedIndexName && !hintContributed
            ? hintedIndexNonContributionReason
            : undefined,
        },
      );
      sink?.onIndexPredicates(
        index.appliedPredicates(queryForIndex, finalFieldFiltered),
        index.selectedIndexEffectContext(indexKeyValues, finalFieldFiltered),
      );
      return {
        analysis,
        kind: 'indexLookup',
        index,
        indexKeyValues,
        candidateLimit: options?.limit !== undefined && options.limit > 0
          ? options.limit - (canSkipCandidates ? candidateSkip : 0)
          : options?.limit,
        canSkipCandidates,
        candidateSkip: canSkipCandidates ? candidateSkip : 0,
        streamIndexCandidates: true,
        canUseKeysAsResult: this.canUseKeysAsResult(
          index,
          queryForIndex,
          analysis.hasResidual,
          finalFieldFiltered,
          indexKeyValues,
        ),
        estimate,
        sourceIndexes: [index.name],
        hintedIndex: hintedIndexName,
        hintContributed,
      };
    }

    const candidates = await index.findCandidatesForKeys(
      indexKeyValues,
      sink,
      readOptions,
    );
    const prepared = index.prepareCandidates(candidates, queryForIndex, options);
    const uniqueIds = Array.from(new Set(prepared.ids));
    sink?.onTimingPart(
      'indexKeyLookup',
      Date.now() - indexLookupStartedAtMs,
      indexKeyValues.length,
    );
    sink?.onIndexEntriesRead(
      index.name,
      indexKeyValues.length,
      prepared.ids.length,
      uniqueIds.length,
    );
    const estimate = this.estimateIndexPlan(index, queryForIndex);
    const hintContributed = hintedIndex === index;
    sink?.onPlanWinner(
      'INDEX_LOOKUP',
      index.name,
      undefined,
      index.stats,
      {
        sourceIndexes: [index.name],
        estimate,
        hintedIndex: hintedIndexName,
        hintContributed,
        hintReason: hintedIndexName && !hintContributed
          ? hintedIndexNonContributionReason
          : undefined,
      },
    );
    sink?.onIndexPredicates(
      index.appliedPredicates(
        queryForIndex,
        prepared.finalFieldFiltered,
      ),
      index.selectedIndexEffectContext(
        indexKeyValues,
        prepared.finalFieldFiltered,
      ),
    );
    const hasSort = sortFields.length > 0;
    const unsafeIdSort = this.idOrderingUnsafe === true &&
      sortFields.length === 1 &&
      sortFields[0] === '_id';
    const skip = options?.skip ?? 0;
    const canSkipCandidates = skip > 0 &&
      !analysis.hasResidual &&
      QueryOptimizer.hasExactIndexProof(
        queryForIndex,
        index.appliedPredicates(queryForIndex, prepared.finalFieldFiltered),
        index.selectedIndexEffectContext(
          indexKeyValues,
          prepared.finalFieldFiltered,
        ),
      ) &&
      (!hasSort || (prepared.ordered && !unsafeIdSort)) &&
      !prepared.orderedEntries;
    const candidateIds = canSkipCandidates
      ? uniqueIds.slice(skip)
      : uniqueIds;
    const candidateLimit = options?.limit !== undefined && options.limit > 0
      ? options.limit - (canSkipCandidates ? skip : 0)
      : options?.limit;
    if (canSkipCandidates && options) options.skip = 0;
    return {
      analysis,
      kind: 'indexLookup',
      index,
      indexKeyValues,
      candidates,
      prepared,
      candidateIds,
      candidateLimit,
      canSkipCandidates,
      canUseKeysAsResult: this.canUseKeysAsResult(
        index,
        queryForIndex,
        analysis.hasResidual ||
          (
            index.keys.length > 1 &&
            queryForIndex[index.keys[index.keys.length - 1].field] !== undefined &&
            !prepared.finalFieldFiltered
          ),
        prepared.finalFieldFiltered,
        indexKeyValues,
      ),
      estimate,
      sourceIndexes: [index.name],
      hintedIndex: hintedIndexName,
      hintContributed,
    };
  }

  private containsOr(query: Record<string, any>): boolean {
    return Object.entries(query).some(([field, value]) => {
      if (field === '$or') return true;
      if (field !== '$and' || !Array.isArray(value)) return false;
      return value.some(clause =>
        isQueryObject(clause) && this.containsOr(clause)
      );
    });
  }

  private hasFullyIndexableOr(query: Record<string, any>): boolean {
    return Object.entries(query).some(([field, value]) => {
      if (
        field === '$or' &&
        QueryOptimizer.fullyIndexableOrPredicate(value) !== undefined
      ) {
        return true;
      }
      return (
        field === '$and' &&
        Array.isArray(value) &&
        value.some(clause =>
          isQueryObject(clause) && this.hasFullyIndexableOr(clause)
        )
      );
    });
  }

  private hasUnrestrictedOr(tree: S3CandidateQueryTree): boolean {
    if (tree.kind === 'unrestricted') {
      return tree.reason === 'OR branch has no candidate source';
    }
    if (tree.kind === 'source') return false;
    return tree.children.some(child => this.hasUnrestrictedOr(child));
  }

  private buildCandidateQueryTree(
    query: Record<string, any>,
  ): S3CandidateQueryTree {
    const children: S3CandidateQueryTree[] = [];
    const directFields: Record<string, any> = {};
    for (const [field, value] of Object.entries(query)) {
      if (field === '$and' && Array.isArray(value)) {
        for (const clause of value) {
          children.push(
            isQueryObject(clause)
              ? this.buildCandidateQueryTree(clause)
              : { kind: 'unrestricted', reason: 'invalid $and branch' },
          );
        }
      } else if (field === '$or' && Array.isArray(value)) {
        children.push({
          kind: 'or',
          children: value.map(clause =>
            isQueryObject(clause)
              ? this.buildCandidateQueryTree(clause)
              : { kind: 'unrestricted', reason: 'invalid $or branch' }
          ),
        });
      } else if (field.startsWith('$')) {
        children.push({ kind: 'source', query: { [field]: value } });
      } else {
        directFields[field] = value;
      }
    }
    if (Object.keys(directFields).length > 0) {
      children.unshift({ kind: 'source', query: directFields });
    }
    if (children.length === 0) {
      return { kind: 'unrestricted', reason: 'empty query branch' };
    }
    if (children.length === 1) return children[0];
    return { kind: 'and', children };
  }

  private classifyCandidateQueryTree(
    tree: S3CandidateQueryTree,
    hintedIndex?: S3CollectionIndex,
    options?: FindOptions,
  ): S3CandidateQueryTree {
    if (tree.kind === 'source') {
      const analysis = QueryOptimizer.analyze(tree.query);
      if (analysis.idLookup) return tree;
      const normalIndex = this.findBestIndex(
        analysis.indexQuery,
        undefined,
        undefined,
        false,
      );
      return normalIndex ||
        (
          hintedIndex &&
          this.hintCanSafelyContribute(
            hintedIndex,
            analysis.indexQuery,
            options,
          )
        )
        ? tree
        : { kind: 'unrestricted', reason: 'no index source for branch' };
    }
    if (tree.kind === 'unrestricted') return tree;

    const children = tree.children.map(child =>
      this.classifyCandidateQueryTree(child, hintedIndex, options)
    );
    if (tree.kind === 'or') {
      return children.some(child => child.kind === 'unrestricted')
        ? { kind: 'unrestricted', reason: 'OR branch has no candidate source' }
        : { kind: 'or', children };
    }

    const restricted = children.filter(child =>
      child.kind !== 'unrestricted'
    );
    if (restricted.length === 0) {
      return { kind: 'unrestricted', reason: 'AND has no candidate source' };
    }
    return {
      kind: 'and',
      children: [
        ...restricted,
        ...children.filter(child => child.kind === 'unrestricted'),
      ],
    };
  }

  private async buildExecutableCandidateTree(
    tree: S3CandidateQueryTree,
    sink: ExplainSink | undefined,
    readOptions: import('../index').CandidateReadOptions | undefined,
    options?: FindOptions,
  ): Promise<S3ExecutableCandidateTree<T> | undefined> {
    if (tree.kind === 'unrestricted') return undefined;
    if (tree.kind === 'source') {
      const normalizedHint = normalizeIndexHint(options?.hint);
      const branchHint =
        normalizedHint !== undefined &&
        !naturalHintDirection(normalizedHint) &&
        !isIdIndexHint(normalizedHint)
          ? resolveIndexHint(normalizedHint, this.loadedIndexes)
          : undefined;
      const branchAnalysis = QueryOptimizer.analyze(tree.query);
      const branchHintCanContribute = branchHint !== undefined &&
        this.hintCanSafelyContribute(
          branchHint,
          branchAnalysis.indexQuery,
          options,
        );
      const plan = await this.selectCandidatePlan(
        tree.query,
        options
          ? {
              sort: options.sort,
              ...(branchHintCanContribute
                ? { hint: options.hint }
                : {}),
            }
          : undefined,
        sink,
        readOptions,
      );
      return plan.kind === 'scan'
        ? undefined
        : { kind: 'source', plan };
    }

    const unrestrictedBranches = tree.children.filter(child =>
      child.kind === 'unrestricted'
    ).length;
    const built: S3ExecutableCandidateTree<T>[] = [];
    for (const child of tree.children) {
      if (child.kind === 'unrestricted') continue;
      const executable = await this.buildExecutableCandidateTree(
        child,
        sink,
        readOptions,
        options,
      );
      if (!executable) {
        if (tree.kind === 'or') return undefined;
        continue;
      }
      built.push(executable);
    }
    if (built.length === 0) return undefined;
    return {
      kind: tree.kind,
      children: built,
      branches: tree.children.length,
      unrestrictedBranches,
    };
  }

  private logicalSourceIndexes(
    tree: S3ExecutableCandidateTree<T>,
  ): string[] {
    if (tree.kind === 'source') {
      if (tree.plan.intersectionSources?.length) {
        return tree.plan.intersectionSources.map(source =>
          source.index.name
        );
      }
      return tree.plan.index?.name ? [tree.plan.index.name] : [];
    }
    return Array.from(new Set(
      tree.children.flatMap(child => this.logicalSourceIndexes(child)),
    ));
  }

  private estimateCandidatePlan(
    plan: S3CandidatePlan<T>,
  ): PlanEstimate | undefined {
    if (plan.kind === 'idLookup') {
      const count = plan.keys?.length ?? 0;
      return {
        candidateIds: count,
        documentGets: count,
        indexEntryReads: 0,
        listOperations: 0,
        indexBytes: 0,
      };
    }
    if (plan.logicalSources) {
      return this.estimateCandidateTree(plan.logicalSources);
    }
    if (plan.intersectionSources) {
      const estimates = plan.intersectionSources.map(source =>
        this.estimateIndexPlan(source.index, plan.analysis.indexQuery)
      );
      return estimates.every(Boolean)
        ? this.composeEstimates(
            estimates as PlanEstimate[],
            'intersection',
          )
        : undefined;
    }
    return plan.index
      ? this.estimateIndexPlan(plan.index, plan.analysis.indexQuery)
      : undefined;
  }

  private estimateCandidateTree(
    tree: S3ExecutableCandidateTree<T>,
  ): PlanEstimate | undefined {
    if (tree.kind === 'source') {
      return this.estimateCandidatePlan(tree.plan);
    }
    const estimates = tree.children.map(child =>
      this.estimateCandidateTree(child)
    );
    if (estimates.some(estimate => estimate === undefined)) {
      return undefined;
    }
    return this.composeEstimates(
      estimates as PlanEstimate[],
      tree.kind,
    );
  }

  private composeEstimates(
    estimates: PlanEstimate[],
    operation: 'intersection' | 'and' | 'or',
  ): PlanEstimate {
    const candidateIds = operation === 'or'
      ? Math.min(
          estimates.reduce(
            (sum, estimate) => sum + (estimate.candidateIds ?? 0),
            0,
          ),
          this.collectionDocumentEstimate(),
        )
      : Math.min(...estimates.map(estimate =>
          estimate.candidateIds ?? Number.POSITIVE_INFINITY
        ));
    const safeCandidateIds = Number.isFinite(candidateIds)
      ? candidateIds
      : undefined;
    return {
      candidateIds: safeCandidateIds,
      documentGets: safeCandidateIds,
      indexEntryReads: estimates.reduce(
        (sum, estimate) => sum + estimate.indexEntryReads,
        0,
      ),
      listOperations: estimates.reduce(
        (sum, estimate) => sum + estimate.listOperations,
        0,
      ),
      indexBytes: estimates.reduce(
        (sum, estimate) => sum + estimate.indexBytes,
        0,
      ),
    };
  }

  private collectionDocumentEstimate(): number {
    const counts = [...this.loadedIndexes.values()]
      .flatMap(index => index.stats
        ? [index.stats.collectionDocumentCount]
        : []);
    return counts.length > 0
      ? Math.max(...counts)
      : Number.POSITIVE_INFINITY;
  }

  private indexPlanHasExactOrder(
    plan: S3CandidatePlan<T>,
    requestedSort?: FindOptions['sort'],
  ): 'exact' | 'none' {
    const sortFields = Object.keys(requestedSort ?? {});
    if (sortFields.length !== 1 || !plan.index) return 'none';
    if (sortFields[0] === '_id') {
      return this.idOrderingUnsafe !== true && plan.prepared?.ordered
        ? 'exact'
        : 'none';
    }
    if (
      plan.index.keys.length === 1 &&
      sortFields[0] === plan.index.keys[0].field &&
      !plan.index.finalFieldUnsafe
    ) {
      return 'exact';
    }
    if (
      !plan.index.finalFieldUnsafe &&
      (
        plan.prepared?.ordered ||
        plan.prepared?.orderedEntries
      )
    ) {
      return 'exact';
    }
    return 'none';
  }

  private logicalTreeHasExactOrder(
    tree: S3ExecutableCandidateTree<T>,
    requestedSort: NonNullable<FindOptions['sort']>,
  ): boolean {
    if (tree.kind === 'source') {
      return this.indexPlanHasExactOrder(
        tree.plan,
        requestedSort,
      ) === 'exact';
    }
    if (tree.kind === 'or') {
      return tree.children.length > 0 &&
        tree.children.every(child =>
          this.logicalTreeHasExactOrder(child, requestedSort)
        );
    }
    return tree.children.length === 1 &&
      this.logicalTreeHasExactOrder(tree.children[0], requestedSort);
  }

  private flattenExactOrderedLogicalBranches(
    tree: S3ExecutableCandidateTree<T>,
    requestedSort: NonNullable<FindOptions['sort']>,
  ): S3CandidatePlan<T>[] | undefined {
    if (tree.kind === 'source') {
      return this.indexPlanHasExactOrder(tree.plan, requestedSort) === 'exact'
        ? [tree.plan]
        : undefined;
    }
    if (tree.kind === 'and' && tree.children.length !== 1) return undefined;
    const branches = tree.children.flatMap(child =>
      this.flattenExactOrderedLogicalBranches(child, requestedSort) ?? []
    );
    return branches.length === this.countExactOrderedLeaves(tree)
      ? branches
      : undefined;
  }

  private countExactOrderedLeaves(
    tree: S3ExecutableCandidateTree<T>,
  ): number {
    if (tree.kind === 'source') return 1;
    return tree.children.reduce(
      (count, child) => count + this.countExactOrderedLeaves(child),
      0,
    );
  }

  private mergeOrderedCandidateSources(
    plans: S3CandidatePlan<T>[],
    query: Record<string, any>,
    requestedSort: NonNullable<FindOptions['sort']>,
    indexName?: string,
    metadata?: CandidatePlanMetadata,
  ): CancellableAsyncIterable<WithId<T>> {
    const sources = plans.flatMap(plan =>
      this.orderedKeySourcesForPlan(plan)
    );
    const iterator = new S3OrderedDocumentIterator(
      sources,
      query,
      requestedSort,
      (key, signal) => this.loadRecordByKey(key, signal),
    );
    return Object.assign(iterator, {
      candidatePlanMetadata: () => metadata ?? ({
        mode: 'indexLookup' as const,
        canUseKeysAsResult: false,
        indexName,
        order: 'exact' as const,
      }),
    });
  }

  private mergeOrderedIdEntries(
    entries: string[][],
    query: Record<string, any>,
    requestedSort: NonNullable<FindOptions['sort']>,
    indexName: string,
    sink?: ExplainSink,
  ): CancellableAsyncIterable<WithId<T>> {
    sink?.onSortLimit(
      false,
      false,
      true,
      'limit served by merging ordered index entries',
    );
    return this.mergeOrderedCandidateSources(
      entries.map(ids => ({
        analysis: QueryOptimizer.analyze({}),
        kind: 'indexLookup',
        candidateIds: ids,
      } as S3CandidatePlan<T>)),
      query,
      requestedSort,
      indexName,
    );
  }

  private orderedKeySourcesForPlan(
    plan: S3CandidatePlan<T>,
  ): CancellableAsyncIterable<string>[] {
    if (plan.prepared?.orderedEntries) {
      return plan.prepared.orderedEntries.map(ids =>
        toCancellableIterable(ids.map(id => this.id2key(id)))
      );
    }
    if (plan.candidateIds) {
      return [toCancellableIterable(
        plan.candidateIds.map(id => this.id2key(id)),
      )];
    }
    if (plan.index && plan.indexKeyValues) {
      return [new S3IndexCandidateKeyIterator(
        plan.index,
        plan.indexKeyValues,
        0,
        id => this.id2key(id),
      )];
    }
    return [];
  }

  private async selectAndCandidateSources(
    mandatoryQuery: Readonly<Record<string, any>>,
    primaryIndex: S3CollectionIndex,
    options: FindOptions | undefined,
    sink: ExplainSink | undefined,
    hintedIndex?: S3CollectionIndex,
  ): Promise<S3AndCandidateSource[]> {
    if (
      Object.keys(options?.sort ?? {}).length > 0 ||
      (
        Object.keys(mandatoryQuery).length < 2 &&
        hintedIndex === undefined
      ) ||
      (
        !primaryIndex.canSatisfyQuery(mandatoryQuery) &&
        primaryIndex !== hintedIndex
      )
    ) {
      return [];
    }

    const eligible = [...this.loadedIndexes.values()].filter(index =>
      (
        index.canSatisfyQuery(mandatoryQuery) &&
        (
          index.keys.length === 1 ||
          mandatoryQuery[index.keys[index.keys.length - 1].field] === undefined
        )
      ) ||
      (
        index === hintedIndex &&
        index.unique &&
        index.hasCompleteDocumentCoverage()
      )
    );
    const selected: Array<{
      index: S3CollectionIndex;
      fields: string[];
      predicates: Record<string, unknown>;
    }> = [];
    const covered = new Set<string>();
    const primary = hintedIndex ?? primaryIndex;
    const ordered = [
      primary,
      ...eligible.filter(index => index !== primary)
        .sort((left, right) =>
          right.scoreForQuery(mandatoryQuery, undefined, undefined, false) -
          left.scoreForQuery(mandatoryQuery, undefined, undefined, false)
        ),
    ];
    for (const index of ordered) {
      if (!eligible.includes(index)) continue;
      const predicates = index.appliedPredicates(mandatoryQuery, false);
      const fields = Object.keys(predicates).filter(field =>
        !covered.has(field)
      );
      const anchoredScan = index === hintedIndex &&
        index.unique &&
        index.hasCompleteDocumentCoverage() &&
        fields.length === 0;
      if (fields.length === 0 && !anchoredScan) continue;
      selected.push({ index, fields, predicates });
      for (const field of fields) covered.add(field);
    }
    if (selected.length < 2) return [];

    const sources = await Promise.all(selected.map(async selection => {
      const keys = await selection.index.findKeysForQueryAsync(
        mandatoryQuery,
        sink,
        options,
      );
      const stats = selection.index.stats;
      const averageMemberships = stats && stats.entryCount > 0
        ? stats.membershipCount / stats.entryCount
        : Number.POSITIVE_INFINITY;
      return {
        index: selection.index,
        keys,
        estimate: keys.length * averageMemberships,
        predicates: selection.predicates,
        effectContext: selection.index.selectedIndexEffectContext(
          keys,
          false,
        ),
      };
    }));
    return sources.sort((left, right) => {
      if (left.index === hintedIndex || right.index === hintedIndex) {
        return left.index === hintedIndex ? -1 : 1;
      }
      if (Number.isFinite(left.estimate) && Number.isFinite(right.estimate)) {
        const difference = left.estimate - right.estimate;
        if (difference !== 0) return difference;
      }
      return this.compareIndexNames(left.index.name, right.index.name);
    });
  }

  private hasExactIntersectionProof(
    query: Record<string, any>,
    sources: S3AndCandidateSource[],
  ): boolean {
    const predicates = Object.assign(
      {},
      ...sources.map(source => source.predicates),
    );
    return QueryOptimizer.hasExactIndexProof(
      query,
      predicates,
      sources.map(source => source.effectContext),
    );
  }

  private async executeCandidatePlan(
    plan: S3CandidatePlan<T>,
    options: FindOptions | undefined,
    sink: ExplainSink | undefined,
    loadDocuments?: CandidateLoadDocuments<T>,
  ): Promise<WithId<T>[]> {
    const { analysis } = plan;
    if (plan.kind === 'idLookup') {
      return this.materializeCandidates(
        plan.keys!,
        'idLookup',
        loadDocuments,
        false,
      );
    }
    if (plan.kind === 'indexLookup') {
      if (plan.empty) return [];
      const index = plan.index!;
      const prepared = plan.prepared!;
      const candidates = plan.candidates!;
      const candidateIds = plan.candidateIds!;
      const candidateLimit = plan.candidateLimit;
      if (prepared) {
        const sortFields = Object.keys(options?.sort ?? {});
        const hasSort = sortFields.length > 0;
        const unsafeIdSort = this.idOrderingUnsafe === true && sortFields.length === 1 && sortFields[0] === '_id';
        if (options?.limit !== undefined && options.limit > 0 && options.sort && prepared.orderedEntries) {
          const merged = await this.mergeOrderedCandidates({
            entries: prepared.orderedEntries,
            query: analysis.original,
            sort: options.sort,
            limit: options.limit,
            indexName: index.name,
            loadDocuments,
          });
          if (merged.examined < new Set(prepared.ids).size) {
            sink?.onSortLimit(false, false, true, 'limit served by merging ordered index entries');
          }
          return merged.matches;
        }
        if (candidateLimit !== undefined && candidateLimit > 0 && (!hasSort || (prepared.ordered && !unsafeIdSort))) {
          const matches: WithId<T>[] = [];
          let examined = 0;
          while (examined < candidateIds.length && matches.length < candidateLimit) {
            const batch = candidateIds.slice(examined, examined + candidateLimit - matches.length);
            const docs = await this.materializeCandidates(
              batch.map(this.id2key.bind(this)), 'indexLookup', loadDocuments, false, index.name,
            );
            for (const doc of docs) {
              if (matchesDocument(doc, analysis.original)) matches.push(doc);
            }
            examined += batch.length;
          }
          if (!hasSort || examined < candidates.reduce((total, entry) => total + entry.length, 0)) {
            sink?.onSortLimit(false, false, true, 'limit served after incremental filtering');
          }
          return matches;
        }
        return this.materializeCandidates(
          candidateIds.map(this.id2key.bind(this)),
          'indexLookup',
          loadDocuments,
          plan.canUseKeysAsResult === true,
          index.name,
        );
      }
    }
    return this.scan(analysis.original, options, sink, loadDocuments);
  }

  public async iterateCandidates(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    readOptions?: import('../index').CandidateReadOptions,
  ): Promise<CancellableAsyncIterable<WithId<T>>> {
    const plan = await this.selectCandidatePlan(
      query,
      options,
      sink,
      { ...readOptions, streamIndexCandidates: true },
    );
    const analysis = plan.analysis;
    if (plan.kind === 'idLookup') {
      return this.materializeCandidatePlan(plan, options, sink);
    }
    if (plan.kind === 'indexLookup') {
      if (plan.empty) return toCancellableIterable([]);
      if (plan.logicalSources) {
        const store = this;
        const exactOrdered = options?.sort &&
          store.logicalTreeHasExactOrder(
            plan.logicalSources,
            options.sort,
          );
        if (exactOrdered) {
          const orderedBranches =
            store.flattenExactOrderedLogicalBranches(
              plan.logicalSources,
              options.sort!,
            );
          if (orderedBranches) {
            sink?.onSortLimit(
              false,
              false,
              true,
              'limit served by merging ordered candidate sources',
            );
            return store.mergeOrderedCandidateSources(
              orderedBranches,
              analysis.original,
              options.sort!,
              plan.index?.name,
              {
                mode: 'indexLookup',
                canUseKeysAsResult: false,
                indexName: plan.index?.name,
                order: 'exact',
              },
            );
          }
        }
        const keys = new S3LogicalCandidateKeyIterator(
          signal => store.iterateLogicalCandidateIds(
            plan.logicalSources!,
            sink,
            readOptions,
            signal,
          ),
          id => store.id2key(id),
        );
        return this.streamCandidates(
          keys,
          analysis.original,
          !options?.sort &&
          options?.limit !== undefined &&
          options.limit > 0
            ? options.limit
            : undefined,
          () => sink?.onSortLimit(
            false,
            false,
            true,
            'limit served after incremental filtering',
          ),
          {
            mode: 'indexLookup',
            canUseKeysAsResult: false,
            indexName: plan.index?.name,
            order: 'none',
          },
        );
      }
      if (plan.intersectionSources) {
        const store = this;
        const keys = new S3AndCandidateKeyIterator(
          plan.intersectionSources,
          id => store.id2key(id),
          sink,
          readOptions,
        );
        if (readOptions?.keysOnly && plan.canUseKeysAsResult) {
          const source = new (class extends CancellableIterator<WithId<T>> {
            private readonly source = keys[Symbol.asyncIterator]();

            constructor() {
              super([keys]);
            }

            protected async readNext(): Promise<IteratorResult<WithId<T>>> {
              const next = await this.source.next();
              if (next.done) return next;
              return {
                done: false,
                value: {
                  _id: next.value.slice(
                    next.value.lastIndexOf('/data/') + 6,
                    -5,
                  ),
                } as WithId<T>,
              };
            }
          })();
          return Object.assign(source, {
            documentsLoaded: () => 0,
            candidatePlanMetadata: (): CandidatePlanMetadata => ({
              mode: 'indexLookup',
              canUseKeysAsResult: true,
              indexName: plan.index?.name,
            }),
          });
        }
        return this.streamCandidates(
          keys,
          analysis.original,
          plan.candidateLimit !== undefined && plan.candidateLimit > 0
            ? plan.candidateLimit
            : undefined,
          () => sink?.onSortLimit(
            false,
            false,
            true,
            'limit served after incremental filtering',
          ),
          {
            mode: 'indexLookup',
            canUseKeysAsResult: plan.canUseKeysAsResult === true,
            indexName: plan.index?.name,
          },
        );
      }
      if (plan.streamIndexCandidates) {
        const index = plan.index!;
        const store = this;
        const keys = new S3IndexCandidateKeyIterator(
          index,
          plan.indexKeyValues!,
          plan.canSkipCandidates ? plan.candidateSkip ?? 0 : 0,
          id => store.id2key(id),
          sink,
          readOptions,
        );
        if (readOptions?.keysOnly && plan.canUseKeysAsResult) {
          const source = new (class extends CancellableIterator<WithId<T>> {
            private readonly source = keys[Symbol.asyncIterator]();

            constructor() {
              super([keys]);
            }

            protected async readNext(): Promise<IteratorResult<WithId<T>>> {
              const next = await this.source.next();
              if (next.done) return next;
              const id = next.value.slice(
                next.value.lastIndexOf('/data/') + 6,
                -5,
              );
              return { done: false, value: { _id: id } as WithId<T> };
            }
          })();
          return Object.assign(source, {
            documentsLoaded: () => 0,
            candidatePlanMetadata: (): CandidatePlanMetadata => ({
              mode: 'indexLookup',
              canUseKeysAsResult: plan.canUseKeysAsResult === true,
              indexName: index.name,
            }),
          });
        }
        const stream = this.streamCandidates(
          keys,
          analysis.original,
          plan.candidateLimit,
          () => sink?.onSortLimit(
            false,
            false,
            true,
            'limit served after incremental filtering',
          ),
          {
            mode: 'indexLookup',
            canUseKeysAsResult: plan.canUseKeysAsResult === true,
            indexName: index.name,
            order: this.indexPlanHasExactOrder(plan, options?.sort),
          },
        );
        return stream;
      }
      const index = plan.index!;
      const prepared = plan.prepared!;
      if (readOptions?.keysOnly && plan.canUseKeysAsResult) {
        const source = toCancellableIterable(
          plan.candidateIds!.map(id => ({ _id: id } as WithId<T>)),
        );
        return Object.assign(source, {
          documentsLoaded: () => 0,
          candidatePlanMetadata: (): CandidatePlanMetadata => ({
            mode: 'indexLookup',
            canUseKeysAsResult: true,
            indexName: plan.index?.name,
          }),
        });
      }
        const sortFields = Object.keys(options?.sort ?? {});
        const hasSort = sortFields.length > 0;
        const unsafeIdSort = this.idOrderingUnsafe === true &&
          sortFields.length === 1 &&
          sortFields[0] === '_id';
        const orderedEntriesRequireMerge = options?.sort &&
          prepared.orderedEntries;
        if (
          orderedEntriesRequireMerge ||
          (hasSort && (!prepared.ordered || unsafeIdSort))
        ) {
          if (
            orderedEntriesRequireMerge &&
            options?.sort
          ) {
            return this.mergeOrderedIdEntries(
              prepared.orderedEntries!,
              analysis.original,
              options.sort,
              index.name,
              sink,
            );
          }
          return this.materializeCandidatePlan(
            plan,
            options,
            sink,
          );
        }

        const store = this;
        const keys = (function* () {
          for (const id of plan.candidateIds!) {
            yield store.id2key(id);
          }
        })();
        return this.streamCandidates(
          toCancellableIterable(keys),
          analysis.original,
          plan.candidateLimit !== undefined && plan.candidateLimit > 0
            ? plan.candidateLimit
            : undefined,
          examined => {
            if (examined < prepared.ids.length) {
              sink?.onSortLimit(
                false,
                false,
                true,
                'limit served after incremental filtering',
              );
            }
          },
          {
            mode: 'indexLookup',
            canUseKeysAsResult: plan.canUseKeysAsResult === true,
            indexName: index.name,
            order: this.indexPlanHasExactOrder(plan, options?.sort),
          },
        );
    }

    const limited = options?.limit !== undefined &&
      options.limit > 0 &&
      Object.keys(options.sort ?? {}).length === 0 &&
      !bsonJsonCodec.containsBsonValue(query);
    const reverseScan = naturalHintDirection(options?.hint) === -1 ||
      plan.scanDirection === -1;
    const scanKeys = reverseScan
      ? toCancellableIterable(
          (await this.listObjectKeys(`${this.collection}/data/`)).reverse(),
        )
      : this.iterateObjectKeys(`${this.collection}/data/`);
    const idIndexOrderIsExact = plan.indexName === '_id_' &&
      this.idOrderingUnsafe !== true &&
      Object.keys(options?.sort ?? {}).length === 1 &&
      Object.keys(options?.sort ?? {})[0] === '_id';
    return this.streamCandidates(
      scanKeys,
      analysis.original,
      limited || idIndexOrderIsExact ? options!.limit : undefined,
      undefined,
      {
        mode: 'scan',
        canUseKeysAsResult: false,
        indexName: plan.indexName,
        order: idIndexOrderIsExact ? 'exact' : 'none',
      },
    );
  }

  private async *iterateLogicalCandidateIds(
    tree: S3ExecutableCandidateTree<T>,
    sink: ExplainSink | undefined,
    readOptions: import('../index').CandidateReadOptions | undefined,
    signal: AbortSignal,
  ): AsyncGenerator<string, void, unknown> {
    if (signal.aborted) throw abortReason(signal);
    if (tree.kind === 'source') {
      yield* this.iterateCandidatePlanIds(
        tree.plan,
        sink,
        readOptions,
        signal,
      );
      return;
    }

    if (tree.kind === 'and') {
      const seedIndex = 0;
      const restrictions: Set<string>[] = [];
      for (let index = 0; index < tree.children.length; index++) {
        if (index === seedIndex) continue;
        restrictions.push(await this.loadLogicalCandidateIds(
          tree.children[index],
          sink,
          readOptions,
          signal,
        ));
      }
      const ids = new Set<string>();
      let seedCount = 0;
      for await (const id of this.iterateLogicalCandidateIds(
        tree.children[seedIndex],
        sink,
        readOptions,
        signal,
      )) {
        seedCount++;
        if (
          !ids.has(id) &&
          restrictions.every(restriction => restriction.has(id))
        ) {
          ids.add(id);
          yield id;
        }
      }
      sink?.onCandidateComposition({
        operation: 'intersection',
        source: tree.unrestrictedBranches > 0
          ? 'commonPredicate'
          : 'intersectedIndexes',
        branches: tree.branches,
        unrestrictedBranches: tree.unrestrictedBranches,
        inputCandidateIds: [seedCount, ...restrictions.map(set => set.size)],
        candidateIds: ids.size,
        sourceIndexes: this.logicalSourceIndexes(tree),
      });
      return;
    }

    const iterators = tree.children.map(child =>
      this.iterateLogicalCandidateIds(
        child,
        sink,
        readOptions,
        signal,
      )
    );
    const exhausted = new Set<number>();
    const seen = new Set<string>();
    const branchCounts = tree.children.map(() => 0);
    try {
      while (exhausted.size < iterators.length) {
        for (let index = 0; index < iterators.length; index++) {
          if (exhausted.has(index) || signal.aborted) continue;
          const next = await iterators[index].next();
          if (next.done) {
            exhausted.add(index);
            continue;
          }
          branchCounts[index]++;
          if (!seen.has(next.value)) {
            seen.add(next.value);
            yield next.value;
          }
        }
      }
      sink?.onCandidateComposition({
        operation: 'union',
        source: tree.unrestrictedBranches > 0
          ? 'commonPredicate'
          : 'indexedBranches',
        branches: tree.branches,
        unrestrictedBranches: tree.unrestrictedBranches,
        inputCandidateIds: branchCounts,
        candidateIds: seen.size,
        sourceIndexes: this.logicalSourceIndexes(tree),
      });
    } finally {
      await Promise.allSettled(iterators.map(iterator =>
        iterator.return(undefined)
      ));
    }
  }

  private async *iterateCandidatePlanIds(
    plan: S3CandidatePlan<T>,
    sink: ExplainSink | undefined,
    readOptions: import('../index').CandidateReadOptions | undefined,
    signal: AbortSignal,
  ): AsyncGenerator<string, void, unknown> {
    if (signal.aborted) throw abortReason(signal);
    if (plan.kind === 'idLookup') {
      const seen = new Set<string>();
      for (const key of plan.keys ?? []) {
        const id = key.slice(key.lastIndexOf('/data/') + 6, -5);
        if (!seen.has(id)) {
          seen.add(id);
          yield id;
        }
      }
      return;
    }
    if (plan.empty) return;
    if (plan.candidateIds) {
      yield* plan.candidateIds;
      return;
    }
    if (plan.intersectionSources) {
      const ids = await this.loadCandidatePlanIds(
        plan,
        sink,
        readOptions,
        signal,
      );
      for (const id of ids) yield id;
      return;
    }
    const index = plan.index!;
    for (const key of plan.indexKeyValues ?? []) {
      if (signal.aborted) throw abortReason(signal);
      let count = 0;
      const entries = index.iterateCandidatesForKeys(
        [key],
        sink,
        { ...readOptions, abortSignal: signal },
      );
      try {
        for await (const candidate of entries) {
          if (signal.aborted) throw abortReason(signal);
          count++;
          yield candidate.id;
        }
      } finally {
        await entries.return(undefined);
      }
      sink?.onIndexEntriesRead(index.name, 1, count, count);
    }
  }

  private async loadLogicalCandidateIds(
    tree: S3ExecutableCandidateTree<T>,
    sink: ExplainSink | undefined,
    readOptions: import('../index').CandidateReadOptions | undefined,
    signal: AbortSignal,
  ): Promise<Set<string>> {
    if (signal.aborted) throw abortReason(signal);
    if (tree.kind === 'source') {
      return this.loadCandidatePlanIds(
        tree.plan,
        sink,
        readOptions,
        signal,
      );
    }

    const childIds: Set<string>[] = [];
    for (const child of tree.children) {
      childIds.push(await this.loadLogicalCandidateIds(
        child,
        sink,
        readOptions,
        signal,
      ));
    }
    const [seed = new Set<string>(), ...remaining] = childIds;
    const result = new Set<string>();
    if (tree.kind === 'or') {
      for (const ids of childIds) {
        for (const id of ids) result.add(id);
      }
    } else {
      for (const id of seed) {
        if (remaining.every(ids => ids.has(id))) result.add(id);
      }
    }
    sink?.onCandidateComposition({
      operation: tree.kind === 'or' ? 'union' : 'intersection',
      source: tree.unrestrictedBranches > 0
        ? 'commonPredicate'
        : tree.kind === 'or'
          ? 'indexedBranches'
          : 'intersectedIndexes',
      branches: tree.branches,
      unrestrictedBranches: tree.unrestrictedBranches,
      inputCandidateIds: childIds.map(ids => ids.size),
      candidateIds: result.size,
      sourceIndexes: this.logicalSourceIndexes(tree),
    });
    return result;
  }

  private async loadCandidatePlanIds(
    plan: S3CandidatePlan<T>,
    sink: ExplainSink | undefined,
    readOptions: import('../index').CandidateReadOptions | undefined,
    signal: AbortSignal,
  ): Promise<Set<string>> {
    if (plan.kind === 'idLookup') {
      return new Set(plan.keys!.map(key =>
        key.slice(key.lastIndexOf('/data/') + 6, -5)
      ));
    }
    if (plan.empty) return new Set();
    if (plan.intersectionSources) {
      const sourceIds: Set<string>[] = [];
      for (const source of plan.intersectionSources) {
        const ids = await this.readIndexCandidateIds(
          source.index,
          source.keys,
          sink,
          readOptions,
          signal,
        );
        sourceIds.push(ids);
        if (ids.size === 0) return new Set();
      }
      const [seed, ...restrictions] = sourceIds;
      return new Set(Array.from(seed).filter(id =>
        restrictions.every(ids => ids.has(id))
      ));
    }
    if (plan.candidateIds) return new Set(plan.candidateIds);
    return this.readIndexCandidateIds(
      plan.index!,
      plan.indexKeyValues!,
      sink,
      readOptions,
      signal,
    );
  }

  private async readIndexCandidateIds(
    index: S3CollectionIndex,
    keys: string[],
    sink: ExplainSink | undefined,
    readOptions: import('../index').CandidateReadOptions | undefined,
    signal: AbortSignal,
  ): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const key of keys) {
      if (signal.aborted) throw abortReason(signal);
      const entries = index.iterateCandidatesForKeys(
        [key],
        sink,
        { ...readOptions, abortSignal: signal },
      );
      let entryCandidates = 0;
      const uniqueBefore = ids.size;
      try {
        for await (const candidate of entries) {
          if (signal.aborted) throw abortReason(signal);
          entryCandidates++;
          ids.add(candidate.id);
        }
      } finally {
        await entries.return(undefined);
      }
      sink?.onIndexEntriesRead(
        index.name,
        1,
        entryCandidates,
        ids.size - uniqueBefore,
      );
    }
    return ids;
  }

  private async materializeCandidatePlan(
    plan: S3CandidatePlan<T>,
    options: FindOptions | undefined,
    sink: ExplainSink | undefined,
  ): Promise<CancellableAsyncIterable<WithId<T>>> {
    const documents = await this.executeCandidatePlan(
      plan,
      options,
      sink,
      async request => {
        const loaded = await request.loadDefault();
        sink?.onDocsLoaded(this.collection, loaded.length, request.mode);
        return loaded;
      },
    );
    const source = toCancellableIterable(documents);
    const metadata: CandidatePlanMetadata = {
      mode: plan.kind,
      canUseKeysAsResult: plan.canUseKeysAsResult === true,
      indexName: plan.index?.name,
    };
    return Object.assign(source, {
      documentsLoaded: () => 0,
      candidatePlanMetadata: () => metadata,
    });
  }

  async findIndexedIntersection(
    outerQuery: Record<string, any>,
    necessaryQueries: Record<string, any>[],
  ): Promise<{
    matchedIds: Set<string>;
    candidateIds: Set<string>;
  } | undefined> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    const outerAnalysis = QueryOptimizer.analyze(outerQuery);
    if (outerAnalysis.hasResidual || outerAnalysis.idLookup) return undefined;

    await this.ensureIndexesLoaded();
    const index = this.findBestIndex(
      outerAnalysis.indexQuery,
      undefined,
      undefined,
      false,
    );
    if (!index) return undefined;
    const queries = [outerQuery, ...necessaryQueries];
    const analyses = queries.map(query => QueryOptimizer.analyze(query));
    if (analyses.some(analysis =>
      analysis.hasResidual ||
      analysis.idLookup ||
      this.findBestIndex(
        analysis.indexQuery,
        undefined,
        undefined,
        false,
      ) !== index
    )) {
      return undefined;
    }

    const keyLists = await Promise.all(analyses.map(analysis =>
      index.findKeysForQueryAsync(analysis.indexQuery)
    ));
    const outerKeys = new Set(keyLists[0]);
    if (keyLists.slice(1).some(keys =>
      keys.length !== outerKeys.size ||
      keys.some(key => !outerKeys.has(key))
    )) {
      return undefined;
    }
    if (keyLists[0].length === 0 && !index.usesKeyEnumeration(
      outerAnalysis.indexQuery,
    )) {
      return undefined;
    }

    const candidates = await index.findCandidatesForKeys(keyLists[0]);
    const prepared = analyses.map(analysis =>
      index.prepareCandidates(candidates, analysis.indexQuery)
    );
    if (prepared.some((result, position) => !index.fullyCoversQuery(
      analyses[position].indexQuery,
      analyses[position].hasResidual,
      result.finalFieldFiltered,
    ))) {
      return undefined;
    }

    const candidateIds = new Set<string>();
    for (const result of prepared.slice(1)) {
      for (const id of result.ids) candidateIds.add(id);
    }
    return {
      matchedIds: new Set(prepared[0].ids),
      candidateIds,
    };
  }

  async findByIds(ids: Iterable<string>): Promise<WithId<T>[]> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    return this.materializeCandidates(
      Array.from(ids, id => this.id2key(id)),
      'idLookup',
      undefined,
      false,
    );
  }

  private async mergeOrderedCandidates(options: {
    entries: string[][];
    query: Record<string, any>;
    sort: NonNullable<FindOptions['sort']>;
    limit: number;
    indexName: string;
    loadDocuments?: CandidateLoadDocuments<T>;
  }): Promise<{ matches: WithId<T>[]; examined: number }> {
    const states = options.entries.map(ids => ({
      ids,
      position: 0,
      head: undefined as { id: string; doc: WithId<T> } | undefined,
    }));
    const loaded = new Map<string, Promise<WithId<T> | undefined>>();
    const seen = new Set<string>();
    const advance = async (state: typeof states[number]): Promise<void> => {
      state.head = undefined;
      while (state.position < state.ids.length) {
        const id = state.ids[state.position++];
        if (seen.has(id)) continue;
        let pending = loaded.get(id);
        if (!pending) {
          pending = this.materializeCandidates(
            [this.id2key(id)], 'indexLookup', options.loadDocuments, false, options.indexName,
          ).then(docs => docs[0]);
          loaded.set(id, pending);
        }

        const doc = await pending;
        if (doc && !seen.has(id)) {
          state.head = { id, doc };
          return;
        }
      }
    };

    await Promise.all(states.map(advance));
    const matches: WithId<T>[] = [];
    const sortHeads = sort<WithId<T>>(options.sort);
    while (matches.length < options.limit) {
      const heads = states.flatMap(state => state.head ? [state.head.doc] : []);
      if (heads.length === 0) break;
      const first = sortHeads(heads)[0];
      const state = states.find(candidate => candidate.head?.doc === first)!;
      const head = state.head!;
      if (!seen.has(head.id)) {
        seen.add(head.id);
        if (matchesDocument(head.doc, options.query)) matches.push(head.doc);
      }
      if (matches.length < options.limit) await advance(state);
    }
    return { matches, examined: loaded.size };
  }

  private async materializeCandidates(
    keys: string[],
    mode: 'idLookup' | 'indexLookup' | 'scan',
    loadDocuments: CandidateLoadDocuments<T> | undefined,
    canUseKeysAsResult: boolean,
    indexName?: string,
  ): Promise<WithId<T>[]> {
    const loadDefault = () => this.loadTheseDocuments(keys);
    if (!loadDocuments) {
      return loadDefault();
    }
    return loadDocuments({
      keys,
      mode,
      canUseKeysAsResult,
      indexName,
      loadDefault,
    });
  }

  private canUseKeysAsResult(
    index: S3CollectionIndex,
    query: Record<string, any>,
    requiresPostLoadFilter = false,
    finalFieldFiltered = false,
    entryKeys: string[] = [],
  ): boolean {
    if (requiresPostLoadFilter) return false;
    if (query.$or !== undefined) {
      return false;
    }

    const supportedFields = new Set(index.keys.map(key => key.field));
    for (const field of Object.keys(query)) {
      if (!supportedFields.has(field)) {
        return false;
      }
    }

    const nonFinalKeys = index.keys.length > 1 ? index.keys.slice(0, -1) : index.keys;
    for (const key of nonFinalKeys) {
      const value = query[key.field];
      if (!supportsLookupValue(value)) {
        return false;
      }
      if (!index.unique && isRegexLookup(value)) {
        return false;
      }
      if (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        !supportsSingleLookupExpression(value)
      ) {
        return false;
      }
    }

    if (index.keys.length > 1) {
      const finalField = index.keys[index.keys.length - 1].field;
      if (query[finalField] !== undefined && !supportsIndexedComparison(query[finalField])) {
        return false;
      }
    }

    return QueryOptimizer.hasExactIndexProof(
      query,
      index.appliedPredicates(query, finalFieldFiltered),
      index.selectedIndexEffectContext(entryKeys, finalFieldFiltered),
    );
  }


  private async loadRecordByKey(
    key: string,
    signal?: AbortSignal,
  ): Promise<WithId<T> | null> {
    try {
      const args = {
        Bucket: this.bucket,
        Key: key,
      };
      getLogger().debug(`Fetching document from S3`, { command: "getObject", args });
      const result = await this.s3.send(
        new GetObjectCommand(args),
        { abortSignal: signal },
      );
      if (!result || !result.Body) return null; //throw Object.assign(new MongoServerError('Not found'), { name: 'NoSuchKey' });
      const data = await getBodyAsString(result);
      const doc = parseDocument<WithId<T>>(data);
      this.documentEtags.set(doc, result.ETag || '');
      return doc;
    } catch (err: any) {
      if (
        err?.name === 'NoSuchKey' ||
        err?.name === 'NotFound' ||
        err?.Code === 'NoSuchKey' ||
        err?.Code === 'NotFound'
      ) {
        return null;
      }
      if (err.name === 'TimeoutError' || err.name === 'NetworkingError' || /network|timeout|etimedout|econnrefused/i.test(err.message)) {
        throw new MongoNetworkError(err.message || 'Network error');
      }
      if (typeof err === 'string') {
        throw new MongoNetworkError(err);
      }
      if (err && typeof err.message === 'string' && /etimedout|network|timeout|econnrefused/i.test(err.message)) {
        throw new MongoNetworkError(err.message || 'Network error');
      }
      if (err && typeof err.toString === 'function' && /etimedout|network|timeout|econnrefused/i.test(err.toString())) {
        throw new MongoNetworkError(err.message || 'Network error');
      }
      throw err;
    }
  }

  /**
   * Scan the S3 bucket for all objects in the collection and filter by query.
   * This is a fallback if no index is available or the query cannot be satisfied by an index.
   */
  private async scan(
    query: Record<string, any> = {},
    options?: FindOptions,
    sink?: ExplainSink,
    loadDocuments?: CandidateLoadDocuments<T>,
  ): Promise<WithId<T>[]> {
    const prefix = `${this.collection}/data/`;
    const scanStartedAtMs = Date.now();
    const canStopAtLimit = options?.limit !== undefined &&
      options.limit > 0 &&
      Object.keys(options.sort ?? {}).length === 0 &&
      !bsonJsonCodec.containsBsonValue(query);

    const naturalDirection = naturalHintDirection(options?.hint);
    if (!loadDocuments && naturalDirection !== -1) {
      const candidates = this.streamCandidates(
        this.iterateObjectKeys(prefix),
        query,
        canStopAtLimit ? options!.limit : undefined,
      );
      const results: WithId<T>[] = [];
      try {
        for await (const document of candidates) {
          results.push(document);
        }
      } catch (error: any) {
        if (error.name === 'NoSuchBucket') return [];
        if (
          error.name === 'TimeoutError' ||
          error.name === 'NetworkingError' ||
          /network|timeout|etimedout|econnrefused/i.test(error.message ?? '')
        ) {
          throw new MongoNetworkError(error.message || 'Network error');
        }
        throw error;
      } finally {
        await candidates.cancel();
      }
      sink?.onTimingPart('scan', Date.now() - scanStartedAtMs, results.length);
      return results;
    }

    let keys: string[];
    try {
      keys = await this.listObjectKeys(prefix);
    } catch (err: any) {
      if (err.name === 'NoSuchBucket') return [];
      if (err.name === 'TimeoutError' || err.name === 'NetworkingError' || /network|timeout|etimedout|econnrefused/i.test(err.message)) {
        throw new MongoNetworkError(err.message || 'Network error');
      }
      throw err;
    }
    if (naturalDirection === -1) keys.reverse();

    if (!loadDocuments) {
      const candidates = this.streamCandidates(
        toCancellableIterable(keys),
        query,
        canStopAtLimit ? options!.limit : undefined,
      );
      const results: WithId<T>[] = [];
      try {
        for await (const document of candidates) results.push(document);
      } finally {
        await candidates.cancel();
      }
      sink?.onTimingPart('scan', Date.now() - scanStartedAtMs, results.length);
      return results;
    }

    if (!canStopAtLimit) {
      const docs = await this.materializeCandidates(keys, 'scan', loadDocuments, false);
      sink?.onTimingPart('scan', Date.now() - scanStartedAtMs, docs.length);
      return docs;
    }

    const matches: WithId<T>[] = [];
    let examined = 0;
    while (examined < keys.length && matches.length < options.limit!) {
      const docs = await this.materializeCandidates(
        keys.slice(examined, examined + 1),
        'scan',
        loadDocuments,
        false,
      );
      if (docs[0] && matchesDocument(docs[0], query)) matches.push(docs[0]);
      examined += 1;
    }
    sink?.onTimingPart('scan', Date.now() - scanStartedAtMs, examined);
    return matches;
  }

  async createIndex(name: string, keys: { field: string, order: 1 | -1 | 'text' }[], options?: CreateIndexOptions): Promise<CollectionIndex> {
    if (this.closed) throw new Error('Store is closed');
    await this.ensureIndexesLoaded();
    const existing = this.loadedIndexes.get(name);
    if (existing) {
      validateExistingIndex(existing, keys, options);
      if (options?.finalFieldUnsafe !== undefined && options.finalFieldUnsafe !== existing.finalFieldUnsafe) {
        const metadata = { name, keys: existing.keys, ...(existing.unique ? { unique: true } : {}),
          finalFieldUnsafe: options.finalFieldUnsafe,
          ...(existing.stats !== undefined ? { stats: existing.stats } : {}) };
        await this.s3.send(new PutObjectCommand({
          Bucket: this.bucket, Key: `${this.collection}/indices/${name}.json`,
          Body: JSON.stringify(metadata), ContentType: 'application/json',
        }));
        existing.finalFieldUnsafe = options.finalFieldUnsafe;
      }
      return existing;
    }
    const s3Index = new S3CollectionIndex(name, keys, {
      s3: this.s3,
      collectionName: this.collection,
      bucket: this.bucket,
      unique: options?.unique,
      finalFieldUnsafe: options?.finalFieldUnsafe,
    });
    s3Index.markDocumentCoverageComplete();
    // Expose last created index instance for test synchronization
    (this as any).lastIndexInstance = s3Index;

    try {
      const allDocs = await this.scan();
      for (const doc of allDocs) {
        await s3Index.addDocument(doc);
      }
      await s3Index.flush();
      s3Index.recordBuildStats(allDocs.length);
    } catch (error) {
      const entryKeys = await this.listObjectKeys(`${this.collection}/indices/${name}/`);
      const cleanupErrors: unknown[] = [];
      for (const key of entryKeys) {
        try {
          await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      if (cleanupErrors.length > 0) {
        throw new MongoServerError(
          `Index build failed and ${cleanupErrors.length} entry file(s) could not be removed`,
          { cause: error instanceof Error ? error : new Error(String(error)) },
        );
      }
      throw error;
    }

    const index = {
      name,
      keys,
      ...(options?.unique === true ? { unique: true } : {}),
      ...(options?.finalFieldUnsafe !== undefined ? { finalFieldUnsafe: options.finalFieldUnsafe } : {}),
      stats: s3Index.stats,
    };
    const args = {
      Bucket: this.bucket,
      Key: `${this.collection}/indices/${name}.json`,
      Body: JSON.stringify(index),
      ContentType: 'application/json',
    };
    getLogger().debug(`Creating index metadata in S3`, { command: "putObject", args });
    await this.s3.send(new PutObjectCommand(args));
    this.loadedIndexes.set(name, s3Index);
    return s3Index;
  }

  /**
   * List all index metadata files for this collection and load index definitions.
   */
  async loadIndexes(): Promise<void> {
    const prefix = `${this.collection}/indices/`;
    const keys = await this.listObjectKeys(prefix, '/');
    for (const key of keys) {
      // Only load index metadata files, not entry files
      // Metadata files are of the form: {collection}/indices/{indexName}.json (no further slashes after /indices/)
      const rel = key.slice((`${this.collection}/indices/`).length);
      if (key.endsWith('.json') && !rel.includes('/')) {
        const result = await this.s3.send(new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }));
        const data = await getBodyAsString(result);
        const meta = JSON.parse(data);
        if (rel === '_id_.json') {
          if (!meta || typeof meta !== 'object' || Array.isArray(meta) ||
              meta.name !== '_id_' || !Array.isArray(meta.keys) || meta.keys.length !== 1 ||
              meta.keys[0]?.field !== '_id' || meta.keys[0]?.order !== 1 ||
              (meta.idOrderingUnsafe !== undefined && typeof meta.idOrderingUnsafe !== 'boolean')) {
            throw new MongoServerError('Invalid _id index metadata');
          }
          this.idOrderingUnsafe = meta.idOrderingUnsafe;
          continue;
        }
        const indexName = meta.name;
        const indexKeys = meta.keys;
        const unique = meta.unique === true;
        if (meta.finalFieldUnsafe !== undefined && typeof meta.finalFieldUnsafe !== 'boolean') {
          throw new MongoServerError(`Invalid finalFieldUnsafe metadata for index ${indexName}`);
        }
        if (meta.stats !== undefined && !this.isValidIndexBuildStats(meta.stats)) {
          throw new MongoServerError(`Invalid stats metadata for index ${indexName}`);
        }
        if (!this.loadedIndexes.has(indexName)) {
          this.loadedIndexes.set(indexName, new S3CollectionIndex(indexName, indexKeys, {
            s3: this.s3,
            collectionName: this.collection,
            bucket: this.bucket,
            unique,
            finalFieldUnsafe: meta.finalFieldUnsafe,
            stats: meta.stats,
          }));
        }
      }
    }
  }

  private isValidIndexBuildStats(value: unknown): value is import('../collectionIndex').IndexBuildStats {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const stats = value as Record<string, unknown>;
    return stats.version === 1 &&
      ['collectionDocumentCount', 'indexedDocumentCount', 'membershipCount', 'entryCount', 'totalEntryBytes']
        .every(field => Number.isSafeInteger(stats[field]) && (stats[field] as number) >= 0);
  }

  private iterateTheseDocuments(
    keys: CancellableAsyncIterable<string>,
    concurrency = this.documentLoadConcurrency,
    refillAfterYield = true,
  ): S3DocumentIterator<T> {
    return new S3DocumentIterator(
      keys,
      concurrency,
      (key, signal) => this.loadRecordByKey(key, signal),
      refillAfterYield,
    );
  }

  private streamCandidates(
    keys: CancellableAsyncIterable<string>,
    query: Record<string, any>,
    limit?: number,
    onDemandSatisfied?: (examined: number) => void,
    metadata?: CandidatePlanMetadata,
  ): CancellableAsyncIterable<WithId<T>> {
    const limited = limit !== undefined && limit > 0;
    const documents = this.iterateTheseDocuments(
      keys,
      limited
        ? Math.min(this.documentLoadConcurrency, limit)
        : this.documentLoadConcurrency,
      !limited,
    );
    const demand = limited
      ? new IteratorDemand<WithId<T>>(documents, limit)
      : undefined;
    if (demand) documents.useDemand(demand);
    return new S3ScanIterator(
      documents,
      query,
      demand,
      onDemandSatisfied,
      metadata,
    );
  }

  private async loadTheseDocuments(keys: string[]): Promise<WithId<T>[]> {
    const documents: WithId<T>[] = [];
    for await (const document of this.iterateTheseDocuments(
      toCancellableIterable(keys),
      keys.length,
    )) {
      documents.push(document);
    }
    return documents;
  }

  /**
   * Get or load an S3CollectionIndex for a given index name.
   */
  getIndex(name: string): S3CollectionIndex | undefined {
    return this.loadedIndexes.get(name);
  }

  /**
   * Store implementation of generic replaceOne interface (no conditional options).
   * S3-specific version will be private.
   */
  async replaceOne(filter: Record<string, any>, doc: Record<string, any>): Promise<void> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    return this.replaceOneInternal(filter, doc);
  }

  /**
   * Internal S3-specific replaceOne with conditional write options.
   */
  private async replaceOneInternal(filter: Record<string, any>, doc: Record<string, any>, options?: { ifMatch?: string; ifNoneMatch?: string }): Promise<void> {
    const id = filter._id ?? doc._id;
    const key = this.id2key(id);
    const body = serializeDocument(doc);

    try {
      const args = {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: 'application/json',
        ...(options?.ifMatch && { IfMatch: options.ifMatch }),
        ...(options?.ifNoneMatch && { IfNoneMatch: options.ifNoneMatch }),
      };

      getLogger().debug(`Putting object to S3`, { command: "putObject", args: { Bucket: args.Bucket, Key: args.Key, Body: args.Body, ContentType: args.ContentType, IfMatch: args.IfMatch, IfNoneMatch: args.IfNoneMatch } });
      await this.s3.send(new PutObjectCommand(args));
    } catch (err: any) {
      if (err.name === 'TimeoutError' || err.name === 'NetworkingError' || /network|timeout|etimedout|econnrefused/i.test(err.message)) {
        throw new MongoNetworkError(err.message || 'Network error', {
          cause: err instanceof Error ? err : new Error(String(err)),
        });
      }
      throw err;
    }
  }

  /**
   * Load a document by _id with ETag for conditional writes (S3-specific).
   */
  private async loadRecordWithETag(id: any): Promise<{ doc: WithId<T>; etag: string } | null> {
    try {
      const key = this.id2key(id);
      const args = {
        Bucket: this.bucket,
        Key: key,
      };
      getLogger().debug(`Fetching document with ETag from S3`, { command: "getObject", args });
      const result = await this.s3.send(new GetObjectCommand(args));
      if (!result || !result.Body) return null;
      const data = await getBodyAsString(result);
      const doc = parseDocument<WithId<T>>(data);
      const etag = result.ETag || '';
      return { doc, etag };
    } catch (err: any) {
      if (err.name === 'NoSuchKey') return null;
      if (err.name === 'TimeoutError' || err.name === 'NetworkingError' || /network|timeout|etimedout|econnrefused/i.test(err.message)) {
        throw new MongoNetworkError(err.message || 'Network error');
      }
      if (typeof err === 'string') {
        throw new MongoNetworkError(err);
      }
      throw err;
    }
  }

  async updateOne(
    id: any,
    applyUpdate: (current: WithId<T>) => WithId<T>,
    validateFilter?: (doc: WithId<T>) => boolean,
    expected?: WithId<T>,
  ): Promise<void> {
    const MAX_RETRIES = 3;
    const logger = getLogger();

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const expectedEtag = expected && this.documentEtags.get(expected);
      const recordWithETag = attempt === 0
        && expected !== undefined
        && expectedEtag !== undefined
        ? { doc: expected, etag: expectedEtag }
        : await this.loadRecordWithETag(id);
      if (!recordWithETag) {
        throw new MongoServerError(`Document with _id ${id} not found`);
      }

      const { doc, etag } = recordWithETag;

      // Validate filter if provided
      if (validateFilter && !validateFilter(doc)) {
        throw new MongoServerError(`Document with _id ${id} does not match filter after reload`);
      }

      const updatedDoc = applyUpdate(doc);

      try {
        logger.debug('Updating document with ETag condition', { _id: id, etag, attempt });
        await this.replaceOneInternal({ _id: updatedDoc._id }, updatedDoc, { ifMatch: etag });
        return; // Success
      } catch (err: any) {
        if (err.$metadata?.httpStatusCode === 412 || err.name === 'PreconditionFailedError') {
          logger.debug('ETag mismatch on attempt', { _id: id, attempt });
          if (attempt < MAX_RETRIES - 1) {
            continue; // Retry: reload and reapply
          } else {
            throw new PreconditionFailedError(
              `Failed to update document after ${MAX_RETRIES} attempts due to conflicting updates. Please try again.`
            );
          }
        }
        throw err;
      }
    }

    throw new PreconditionFailedError(`Failed to update document after ${MAX_RETRIES} attempts`);
  }

  async insertOne(id: any, doc: WithId<T>): Promise<void> {
    const logger = getLogger();
    const key = this.id2key(id);
    const body = serializeDocument(doc);
    try {
      logger.debug('Inserting document with duplicate check', { _id: id });
      // Use IfNoneMatch: '*' to ensure the document doesn't already exist
      await this.replaceOneInternal({ _id: id }, doc, { ifNoneMatch: '*' });
    } catch (err: any) {
      // Handle S3 412 (PreconditionFailed) as DuplicateKeyError
      if (err.$metadata?.httpStatusCode === 412 || err.name === 'PreconditionFailed') {
        throw new DuplicateKeyError(
          `E11000 duplicate key error collection: ${this.collection} index: _id_ dup key: { _id: ${id} }`
        );
      }
      if (err instanceof MongoNetworkError) {
        let stored: WithId<T> | null;
        try {
          stored = await this.loadRecordByKey(key);
        } catch (verificationError) {
          if (verificationError instanceof Error && verificationError.name === 'NoSuchKey') {
            stored = null;
          } else {
            throw new MongoWriteOutcomeUnknownError(
              `Insert ${id} failed with "${err.message}", and its outcome could not be verified after "${verificationError instanceof Error ? verificationError.message : String(verificationError)}"; any unique index claims were retained`,
              {
                cause: verificationError instanceof Error
                  ? verificationError
                  : new Error(String(verificationError)),
              },
            );
          }
        }

        if (stored && serializeDocument(stored) === body) {
          throw new MongoWriteOutcomeUnknownError(
            `A document matching insert ${id} exists, but it is unknown whether this attempt created it; any unique index claims were retained`,
            {
              cause: err instanceof Error ? err : new Error(String(err)),
            },
          );
        }
        if (stored) {
          throw new DuplicateKeyError(
            `E11000 duplicate key error collection: ${this.collection} index: _id_ dup key: { _id: ${id} }`
          );
        }
      }
      throw err;
    }
  }

  async close() {
    this.closed = true;
  }
}

async function getBodyAsString(result: GetObjectCommandOutput): Promise<string> {
  const stream = result.Body as Readable;
  const data = await new Promise<string>((resolve, reject) => {
    let str = '';
    stream.on('data', chunk => (str += chunk));
    stream.on('end', () => resolve(str));
    stream.on('error', reject);
  });
  return data;
}

function serializeDocument(document: Record<string, any>): string {
  return bsonJsonCodec.serialize(document);
}

function parseDocument<T>(json: string): T {
  return bsonJsonCodec.parse<T>(json);
}

function isQueryObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Operation cancelled', 'AbortError');
}

function supportsLookupValue(value: any): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (value instanceof Date) {
    return true;
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    if (isRegularExpression(value)) {
      return true;
    }
    if (Array.isArray(value.$in)) {
      return true;
    }
    return value.$eq !== undefined ||
      value.$regex !== undefined ||
      ['$gt', '$gte', '$lt', '$lte'].some(operator =>
        Object.prototype.hasOwnProperty.call(value, operator));
  }
  return true;
}

function isRegexLookup(value: any): boolean {
  return isRegularExpression(value) ||
    (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, '$regex')
    );
}

function supportsSingleLookupExpression(value: Record<string, any>): boolean {
  if (isRegularExpression(value)) return true;
  const keys = Object.keys(value);
  if (keys.length === 1) return true;
  if (keys.length > 0 && keys.every(key =>
    ['$eq', '$gt', '$gte', '$lt', '$lte'].includes(key))) return true;
  return keys.length === 2 &&
    Object.prototype.hasOwnProperty.call(value, '$regex') &&
    Object.prototype.hasOwnProperty.call(value, '$options');
}

function supportsIndexedComparison(value: any): boolean {
  if (isRegularExpression(value)) {
    return true;
  }
  if (value === undefined || value === null) {
    return false;
  }
  if (Array.isArray(value)) {
    return false;
  }
  if (typeof value !== 'object') {
    return true;
  }

  const operators = Object.entries(value)
    .filter(([key]) => key.startsWith('$') && key !== '$options');
  if (operators.length === 0) {
    return true;
  }

  if (operators.some(([operator]) => operator === '$not')) {
    return false;
  }

  return operators.every(([operator]) => {
    if (operator === '$or') {
      return false;
    }
    return !!getOperator(operator);
  });
}
