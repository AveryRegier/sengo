import { Follower } from 'clox';
import type {
  CandidatePlanMetadata,
  CollectionStore,
} from '../../repository/index';
import type { FindCursor, WithId } from '../../types';
import { projectDocument, validateProjection } from '../../util/projection';
import { BoundedSort, sort } from '../../util/sort.js';
import {
  createExplainSink,
  type ExplainOperationType,
  type ExplainResult,
  type ExplainSink,
  type ExplainVerbosity,
} from '../explain';
import { getLogger } from '../logger';
import { LoadCursor } from './cursor.js';
import { DistinctValueCollector } from './distinct';
import { describeQueryExpressions } from './expr/explain';
import { assertSupportedQueryOperators } from './queryValidation';
import { filterMatchingDocuments } from './queryFilter';
import type { CountDocumentsOptions, FindOptions } from './types';
import {
  CancellableIterator,
  toCancellableIterable,
  type CancellableAsyncIterable,
} from '../../util/cancellableIterator';
import { matchesDocument } from './queryFilter';

type SearchCollection<T> = {
  readonly name: string;
  readonly store: CollectionStore<T>;
};

type ReadExplainStats = {
  docsLoaded: number;
  docsMatched: number;
  hasSort: boolean;
  hasLimit: boolean;
  limitServedByIndex: boolean;
  limitNote?: string;
  loadMode: 'idLookup' | 'indexLookup' | 'scan';
  postLoadVerification?: boolean;
};

class SearchResultIterator<T> extends CancellableIterator<WithId<T>> {
  private readonly candidates: AsyncIterator<WithId<T>>;
  private skipped = 0;
  private emitted = 0;

  constructor(
    candidates: CancellableAsyncIterable<WithId<T>>,
    private readonly query: Record<string, any>,
    private readonly options?: FindOptions,
  ) {
    super([candidates]);
    this.candidates = this.upstream<WithId<T>>();
  }

  protected async readNext(): Promise<IteratorResult<WithId<T>>> {
    while (true) {
      if (
        this.options?.limit !== undefined &&
        this.options.limit > 0 &&
        this.emitted >= this.options.limit
      ) {
        return { done: true, value: undefined };
      }
      const next = await this.candidates.next();
      if (next.done) return next;
      if (!matchesDocument(next.value, this.query)) continue;
      const skip = this.options?.skip ?? 0;
      if (this.skipped < skip) {
        this.skipped++;
        continue;
      }
      const value = this.options?.projection
        ? projectDocument<WithId<T>, WithId<T>>(
          next.value,
          this.options.projection,
          this.query,
        )
        : next.value;
      this.emitted++;
      return { done: false, value };
    }
  }
}

export class CollectionSearch<T> {
  constructor(private readonly collection: SearchCollection<T>) {}

  async distinct(
    field: keyof T | string,
    filter: Record<string, any> = {},
  ): Promise<unknown[]> {
    assertSupportedQueryOperators(filter);
    const fieldPath = String(field);
    const collector = new DistinctValueCollector(fieldPath);
    let indexedValue: unknown[] | undefined;

    const source = await this.collection.store.iterateCandidates(
      filter,
      undefined,
      undefined,
      {
        forceIndexEntryRefresh: true,
        keysOnly: canReturnIndexedDistinctValueFromMetadata(fieldPath, filter),
      },
    );
    const metadata = source.candidatePlanMetadata?.() as
      CandidatePlanMetadata | undefined;
    const documents: WithId<T>[] = [];
    try {
      for await (const document of source) {
        if (
          metadata?.mode === 'indexLookup' &&
          metadata.canUseKeysAsResult &&
          canReturnIndexedDistinctValueFromMetadata(fieldPath, filter)
        ) {
          indexedValue = [filter[fieldPath]];
          break;
        }
        if (matchesDocument(document, filter)) documents.push(document);
      }
    } finally {
      await source.cancel();
    }

    return indexedValue ?? collector.collect(documents);
  }

  find(query: Record<string, any>, options: FindOptions & { explain: ExplainVerbosity }): Promise<ExplainResult<WithId<T>[]>>;
  find(query: Record<string, any>, options?: FindOptions): FindCursor<WithId<T>>;
  find(query: Record<string, any>, options?: FindOptions): any {
    const sink = createExplainSink({
      opType: 'find',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: !!options?.sort,
      hasLimit: options?.limit !== undefined,
      collectionName: this.collection.name,
    });

    const loader = (cursorOptions: FindOptions) =>
      this.loadFindResults(query, cursorOptions, sink, 'find');
    const iteratorLoader = (cursorOptions: FindOptions) =>
      this.iterateFindResults(query, cursorOptions, sink);
    const collectIteratorLoader = async (
      cursorOptions: FindOptions,
      iteratorSink: ExplainSink,
    ): Promise<WithId<T>[]> => {
      const source = await this.iterateFindResults(
        query,
        cursorOptions,
        iteratorSink,
      );
      let docs: WithId<T>[] = [];
      try {
        docs = await collectFindResults(
          source,
          query,
          cursorOptions,
        );
      } finally {
        await source.cancel();
      }
      await this.recordReadExplain(iteratorSink, query, {
        docsLoaded: source.documentsLoaded?.() ?? docs.length,
        docsMatched: docs.length,
        hasSort: !!cursorOptions.sort,
        hasLimit: cursorOptions.limit !== undefined,
        limitServedByIndex: false,
        loadMode: 'scan',
      });
      return docs;
    };
    const explainLoader = async (
      cursorOptions: FindOptions,
      verbosity: ExplainVerbosity,
    ): Promise<ExplainResult<WithId<T>[]>> => {
      const explainSink = createExplainSink({
        opType: 'find',
        namespace: this.collection.name,
        verbosity,
        hasSort: !!cursorOptions.sort,
        hasLimit: cursorOptions.limit !== undefined,
        collectionName: this.collection.name,
      });
      const startMs = Date.now();
      return collectIteratorLoader(
        { ...cursorOptions, explain: verbosity },
        explainSink,
      ).then(docs => {
        explainSink.onOpEnd(true, Date.now() - startMs);
        return explainSink.finalize(docs) ?? ({
          ok: 1,
          namespace: this.collection.name,
          command: { type: 'find', query, options: cursorOptions },
          result: docs,
        } as ExplainResult<WithId<T>[]>);
      }).catch(error => {
        explainSink.onOpEnd(false, Date.now() - startMs);
        throw error;
      });
    };
    if (options?.explain) {
      const startMs = Date.now();
      return collectIteratorLoader(options, sink)
        .then((docs): ExplainResult<WithId<T>[]> => {
          sink.onOpEnd(true, Date.now() - startMs);
          return sink.finalize(docs) ?? ({
            ok: 1,
            namespace: this.collection.name,
            command: { type: 'find', query, options },
            result: docs,
          } as ExplainResult<WithId<T>[]>);
        })
        .catch(error => {
          sink.onOpEnd(false, Date.now() - startMs);
          throw error;
        });
    }

    return new LoadCursor<WithId<T>>(
      loader,
      options,
      async cursorOptions => (await loader(cursorOptions)).length,
      explainLoader,
      iteratorLoader,
    );
  }

  private async iterateFindResults(
    query: Record<string, any>,
    options: FindOptions,
    sink: ExplainSink,
  ): Promise<CancellableAsyncIterable<WithId<T>>> {
    if (!options.explain) assertSupportedQueryOperators(query);
    if (options.projection) validateProjection(options.projection);
    const candidateOptions = {
      ...options,
      ...(options.limit !== undefined && options.limit > 0
        ? { limit: options.limit + (options.skip ?? 0) }
        : {}),
    };
    const candidates = await this.collection.store.iterateCandidates(
      query,
      candidateOptions,
      sink,
    );
    options.skip = candidateOptions.skip ?? 0;
    const metadata = candidates.candidatePlanMetadata?.() as
      CandidatePlanMetadata | undefined;
    if (metadata?.candidateSkipApplied) {
      candidateOptions.skip = 0;
    }
    if (options.sort && metadata?.order !== 'exact') {
      const deferred = new SearchResultIterator(candidates, query, {
        ...options,
        skip: 0,
        limit: undefined,
        projection: undefined,
      });
      let sorted: WithId<T>[] = [];
      try {
        sorted = await collectFindResults(
          deferred,
          query,
          options,
        );
      } finally {
        await candidates.cancel();
      }
      const source = toCancellableIterable(sorted);
      return Object.assign(source, {
        candidatePlanMetadata: () => ({
          ...metadata,
          order: 'exact' as const,
        }),
        documentsLoaded: () => candidates.documentsLoaded?.(),
      });
    }
    return new SearchResultIterator(candidates, query, {
      ...options,
      skip: candidateOptions.skip,
    });
  }

  findOne(query: Record<string, any>, options: FindOptions & { explain: ExplainVerbosity }): Promise<ExplainResult<WithId<T> | null>>;
  findOne(query: Record<string, any>, options?: FindOptions): Promise<WithId<T> | null>;
  findOne(query: Record<string, any>, options?: FindOptions): any {
    const sink = createExplainSink({
      opType: 'findOne',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: !!options?.sort,
      hasLimit: true,
      collectionName: this.collection.name,
    });
    const loader = async () => {
      const docs = await this.loadFindResults(query, { ...options, limit: 1 }, sink, 'findOne');
      return docs.length > 0 ? docs[0] : null;
    };

    if (options?.explain) {
      const startMs = Date.now();
      return loader()
        .then((doc): ExplainResult<WithId<T> | null> => {
          sink.onOpEnd(true, Date.now() - startMs);
          return sink.finalize(doc) ?? ({
            ok: 1,
            namespace: this.collection.name,
            command: { type: 'findOne', query, options },
            result: doc,
          } as ExplainResult<WithId<T> | null>);
        })
        .catch(error => {
          sink.onOpEnd(false, Date.now() - startMs);
          throw error;
        });
    }

    return loader();
  }

  countDocuments(filter: Record<string, any>, options: CountDocumentsOptions & { explain: ExplainVerbosity }): Promise<ExplainResult<number>>;
  countDocuments(filter?: Record<string, any>, options?: CountDocumentsOptions): Promise<number>;
  countDocuments(filter: Record<string, any> = {}, options?: CountDocumentsOptions): any {
    const sink = createExplainSink({
      opType: 'countDocuments',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: false,
      hasLimit: options?.limit !== undefined,
      collectionName: this.collection.name,
    });

    const logger = getLogger();
    const follower = new Follower(logger);
    const loader = async () => {
      if (!options?.explain) assertSupportedQueryOperators(filter);
      const loadStartMs = Date.now();
      let count = 0;
      let usedIndexOnly = false;
      let loadedDocsCount = 0;
      let loadMode: 'idLookup' | 'indexLookup' | 'scan' = 'scan';
      const source = await follower.follow(
        () => this.collection.store.iterateCandidates(
          filter,
          undefined,
          sink,
          { keysOnly: true },
        ),
        logger => logger.addContexts({
          cn: 'SengoCollection',
          fn: 'countDocuments',
          collection: this.collection.name,
        }),
      );
      const metadata = source.candidatePlanMetadata?.() as CandidatePlanMetadata | undefined;
      loadMode = metadata?.mode ?? 'scan';
      usedIndexOnly = metadata?.mode === 'indexLookup' &&
        metadata.canUseKeysAsResult;
      try {
        for await (const document of source) {
          if (usedIndexOnly || matchesDocument(document, filter)) count++;
        }
      } finally {
        await source.cancel();
      }
      loadedDocsCount = source.documentsLoaded?.() ?? (usedIndexOnly ? 0 : count);
      sink.onTimingPart('documentLoad', Date.now() - loadStartMs, loadedDocsCount);

      const sliced = applyCountWindow(
        Array.from({ length: count }, (_, index) => index),
        normalizeCountOption(options?.skip),
        normalizeCountOption(options?.limit),
      );
      await this.recordReadExplain(sink, filter, {
        docsLoaded: usedIndexOnly ? 0 : loadedDocsCount,
        docsMatched: sliced.length,
        hasSort: false,
        hasLimit: options?.skip !== undefined || options?.limit !== undefined,
        limitServedByIndex: usedIndexOnly,
        limitNote: usedIndexOnly ? 'count satisfied by index lookup only' : undefined,
        loadMode,
        postLoadVerification: !usedIndexOnly,
      });

      return sliced.length;
    };

    if (options?.explain) {
      const startMs = Date.now();
      return loader()
        .then((count): ExplainResult<number> => {
          sink.onOpEnd(true, Date.now() - startMs);
          return sink.finalize(count) ?? ({
            ok: 1,
            namespace: this.collection.name,
            command: { type: 'countDocuments', query: filter, options },
            result: count,
          } as ExplainResult<number>);
        })
        .catch(error => {
          sink.onOpEnd(false, Date.now() - startMs);
          throw error;
        });
    }

    return loader();
  }

  async findOneForWrite(
    query: Record<string, any>,
    options: FindOptions,
    sink: ExplainSink,
    operation:
      | 'findOneAndUpdate'
      | 'findOneAndReplace'
      | 'findOneAndDelete'
      | 'deleteOne',
  ): Promise<WithId<T> | null> {
    const docs = await this.loadFindResults(
      query,
      { ...options, limit: 1 },
      sink,
      operation,
    );
    return docs[0] ?? null;
  }

  private async loadFindResults(
    query: Record<string, any>,
    options: FindOptions | undefined,
    sink: ExplainSink,
    operation: ExplainOperationType,
  ): Promise<WithId<T>[]> {
    const logger = getLogger();
    const follower = new Follower(logger);
    const loadStartMs = Date.now();
    let docsLoaded = 0;
    const docs = await follower.follow(
      async () => {
        const source = await this.iterateFindResults(
          query,
          options ?? {},
          sink,
        );
        try {
          const result = await collectFindResults(
            source,
            query,
            options ?? {},
          );
          docsLoaded = source.documentsLoaded?.() ?? result.length;
          return result;
        } finally {
          await source.cancel();
        }
      },
      logger => logger.addContexts({
        cn: 'SengoCollection',
        fn: operation,
        collection: this.collection.name,
      }),
    );
    const loadedCount = options?.explain ? docsLoaded : docs.length;
    sink.onTimingPart('documentLoad', Date.now() - loadStartMs, loadedCount);

    await this.recordReadExplain(sink, query, {
      docsLoaded: loadedCount,
      docsMatched: docs.length,
      hasSort: !!options?.sort,
      hasLimit: options?.limit !== undefined,
      limitServedByIndex: false,
      loadMode: 'scan',
    });
    return docs;
  }

  private async recordReadExplain(
    sink: ExplainSink,
    query: Record<string, any>,
    stats: ReadExplainStats,
  ): Promise<void> {
    const indexPredicates = sink.getIndexPredicates();
    const selectedIndexes = sink.getSelectedIndexEffectContexts();
    sink.onDocsLoaded(this.collection.name, stats.docsLoaded, stats.loadMode);
    sink.onDocsMatched(stats.docsMatched);
    sink.onSortLimit(
      stats.hasSort,
      stats.hasLimit,
      stats.limitServedByIndex,
      stats.limitNote,
    );

    for (const [field, value] of Object.entries(query)) {
      for (const expr of describeQueryExpressions(
        field,
        value,
        indexPredicates,
        selectedIndexes.length > 0
          ? selectedIndexes
          : sink.getSelectedIndexEffectContext(),
      )) {
        sink.onExprStat(
          expr.field,
          expr.operator,
          expr.implemented,
          expr.appliedAt,
          expr.note,
          expr.indexEffect,
          stats.postLoadVerification ?? true,
        );
      }
    }
  }
}

async function collectFindResults<T>(
  source: AsyncIterable<WithId<T>>,
  query: Record<string, any>,
  options: FindOptions,
): Promise<WithId<T>[]> {
  if (!options.sort) {
    const docs: WithId<T>[] = [];
    for await (const document of source) docs.push(document);
    return docs;
  }
  const metadata = (source as CancellableAsyncIterable<WithId<T>>)
    .candidatePlanMetadata?.() as CandidatePlanMetadata | undefined;
  if (metadata?.order === 'exact') {
    const docs: WithId<T>[] = [];
    for await (const document of source) docs.push(document);
    return docs;
  }

  const skip = options.skip ?? 0;
  const limit = options.limit ?? 0;
  let docs: WithId<T>[];
  if (limit > 0) {
    const bounded = new BoundedSort<WithId<T>>(
      options.sort,
      skip + limit,
    );
    for await (const document of source) bounded.add(document);
    docs = bounded.toArray().slice(skip);
  } else {
    docs = [];
    for await (const document of source) docs.push(document);
    sort<WithId<T>>(options.sort)(docs);
    if (skip > 0) docs.splice(0, skip);
  }

  if (limit > 0) docs.splice(limit);
  if (options.projection) {
    for (let index = 0; index < docs.length; index++) {
      docs[index] = projectDocument<WithId<T>, WithId<T>>(
        docs[index],
        options.projection,
        query,
      );
    }
  }
  return docs;
}

function normalizeCountOption(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.floor(value));
}

function applyCountWindow<T>(docs: T[], skip?: number, limit?: number): T[] {
  const afterSkip = skip && skip > 0 ? docs.slice(skip) : docs;
  return limit !== undefined ? afterSkip.slice(0, limit) : afterSkip;
}

function canReturnIndexedDistinctValueFromMetadata(
  field: string,
  filter: Record<string, any>,
): boolean {
  if (
    Object.keys(filter).length !== 1 ||
    !Object.prototype.hasOwnProperty.call(filter, field)
  ) {
    return false;
  }
  const value = filter[field];
  return value === null ||
    (typeof value !== 'object' && typeof value !== 'function');
}
