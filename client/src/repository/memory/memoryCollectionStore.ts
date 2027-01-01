import type { CandidateLoadDocuments, CollectionStore } from '../index';
import { ObjectId } from 'bson';
import type { CollectionIndex } from '../collectionIndex';
import { BaseCollectionIndex, validateExistingIndex } from '../collectionIndex';
import { MongoClientClosedError, MongoInvalidArgumentError, MongoServerError, DuplicateKeyError } from '../../errors.js';
import { CreateIndexOptions, WithId } from '../../types';
import { ExplainSink } from '../../client/explain';
import { QueryOptimizer } from '../../client/search/queryOptimizer';
import type { FindOptions } from '../../client/search/types';
import { toCancellableIterable } from '../../util/cancellableIterator';
import {
  isIdIndexHint,
  naturalHintDirection,
  normalizeIndexHint,
  resolveIndexHint,
} from '../../client/search/hint.js';

export class MemoryCollectionIndex extends BaseCollectionIndex implements CollectionIndex {
  private entries: Map<string, any> = new Map(); // Map from index key to IndexEntry

  constructor(name: string, keys: { field: string; order: 1 | -1 | 'text' }[], unique = false) {
    super(name, keys, unique);
  }

  public override getIndexMap() {
    return this.entries;
  }

  // Override fetch to return from memory
  protected async fetch(key: string, sink?: ExplainSink): Promise<any> {
    const entry = this.entries.get(key);
    if (entry) {
      sink?.onCacheEvent('index', this.name, this.name, 'file', 'hit');
      return entry;
    }
    sink?.onCacheEvent('index', this.name, this.name, 'file', 'miss');
    const newEntry = this.createEntry();
    this.entries.set(key, newEntry);
    return newEntry;
  }

  async findIdsForKey(key: string, options?: Record<string, any>, sink?: ExplainSink): Promise<string[]> {
    let entry = await this.fetch(key, sink);
    return entry.toArray(options);
  }

  public async findKeysForQueryAsync(
    query: Record<string, any>,
    sink?: ExplainSink,
    options?: FindOptions,
  ): Promise<string[]> {
    const sortOnly = this.canSatisfySortOnly(query, options);
    const normalizedHint = normalizeIndexHint(options?.hint);
    const forcedIndexScan =
      normalizedHint !== undefined &&
      naturalHintDirection(normalizedHint) === undefined &&
      !this.canSatisfyQuery(query);
    if (sortOnly) {
      const keys = this.sortEntryKeys(
        [...this.entries.keys()],
        options!.sort![this.keys[0].field],
      ).slice(0, options!.limit);
      sink?.onIndexKeys(this.name, keys.length);
      return keys;
    }
    const lookupFields = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    if (
      !forcedIndexScan &&
      !lookupFields.some(({ field }) =>
        this.requiresIndexKeyEnumeration(query[field]))
    ) {
      const keys = this.findKeysForQuery(query, sink);
      return this.sortLookupKeysForQuery(keys, query, options?.sort);
    }
    const keys = [...this.entries.keys()].filter(key =>
      forcedIndexScan || this.entryKeyMatchesQuery(key, query)
    );
    const sortFields = Object.keys(options?.sort ?? {});
    const ordered =
      forcedIndexScan &&
      this.keys.length === 1 &&
      sortFields.length === 1 &&
      sortFields[0] === this.keys[0].field
        ? this.sortEntryKeys(keys, options!.sort![this.keys[0].field])
        : keys;
    sink?.onIndexKeys(this.name, ordered.length);
    return ordered;
  }

  public usesKeyEnumeration(query: Record<string, any>): boolean {
    const lookupFields = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    return lookupFields.some(({ field }) =>
      this.requiresIndexKeyEnumeration(query[field]));
  }
}

export class MemoryCollectionStore<T> implements CollectionStore<T> {
  // Expose last created index for testing
  public lastIndexInstance?: MemoryCollectionIndex;
  private documents: (WithId<T> & { [key: string]: any })[] = [];
  name: string;
  private closed = false;
  private indexes: Map<string, MemoryCollectionIndex> = new Map();
  private idOrderingUnsafe?: boolean;

  constructor(name?: string) {
    this.name = name || '';
  }

  async getIndexes(): Promise<Map<string, CollectionIndex>> {
      return Promise.resolve(this.indexes as Map<string, CollectionIndex>) ;
  }

  async getIdOrderingUnsafe(): Promise<boolean | undefined> {
    this.checkClosure();
    return this.idOrderingUnsafe;
  }

  async estimatedDocumentCount(): Promise<number> {
    this.checkClosure();
    return this.documents.length;
  }

  async setIdOrderingUnsafe(unsafe: boolean): Promise<void> {
    this.checkClosure();
    this.idOrderingUnsafe = unsafe;
  }

  private checkClosure() {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
  }

  /**
   * Find the best matching index for the query.
   * Uses the index scoring logic from the base class.
   * Prefers indexes that match both query fields and sort fields.
   */
  private findBestIndex(
    query: Record<string, any>,
    options?: any,
    sink?: ExplainSink,
    allowSortOnly = true,
    hintedIndex?: MemoryCollectionIndex,
  ): MemoryCollectionIndex | undefined {
    const candidates = [...this.indexes.values()].map(index => {
      const score = index.scoreForQuery(
        query,
        options,
        sink,
        allowSortOnly,
      );
      const stats = index.stats;
      const keys = score > 0 && !index.usesKeyEnumeration(query)
        ? index.findKeysForQuery(query)
        : [];
      const candidateIds = stats && stats.entryCount > 0 &&
        index.canSatisfyQuery(query)
        ? keys.length * stats.membershipCount / stats.entryCount
        : Number.POSITIVE_INFINITY;
      return {
        index,
        score,
        candidateIds,
        exactWindow: score >= 10,
        hinted: index === hintedIndex,
      };
    });
    const eligible = candidates.filter(candidate => candidate.score > 0);
    const rankByStats = eligible.length > 1 &&
      eligible.every(candidate => Number.isFinite(candidate.candidateIds));
    eligible.sort((left, right) => {
      if (left.exactWindow !== right.exactWindow) {
        return left.exactWindow ? -1 : 1;
      }
      if (left.hinted !== right.hinted) return left.hinted ? -1 : 1;
      if (rankByStats && left.candidateIds !== right.candidateIds) {
        return left.candidateIds - right.candidateIds;
      }
      if (left.score !== right.score) return right.score - left.score;
      return left.index.name < right.index.name
        ? -1
        : left.index.name > right.index.name
          ? 1
          : 0;
    });
    return eligible[0]?.index;
  }

  private async materializeCandidates(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    _loadDocuments?: CandidateLoadDocuments<T>,
    _readOptions?: import('../index').CandidateReadOptions,
  ): Promise<WithId<T>[]> {
    this.checkClosure();
    const loadDocuments = _loadDocuments;
    const analysis = QueryOptimizer.analyze(query);
    const queryForIndex = analysis.indexQuery;
    const normalizedHint = normalizeIndexHint(options?.hint);
    const naturalDirection = naturalHintDirection(normalizedHint);
    const idIndexHint = isIdIndexHint(normalizedHint);
    const hintedIndex = normalizedHint !== undefined &&
      !naturalDirection &&
      !idIndexHint
      ? resolveIndexHint(normalizedHint!, this.indexes)
      : undefined;
    const hintCanContribute = hintedIndex !== undefined &&
      (
        hintedIndex.canSatisfyQuery(queryForIndex) ||
        (
          hintedIndex.unique &&
          hintedIndex.hasCompleteDocumentCoverage() &&
          (
            Object.keys(options?.sort ?? {}).length === 0 ||
            (
              hintedIndex.keys.length === 1 &&
              Object.keys(options?.sort ?? {}).length === 1 &&
              Object.keys(options!.sort!)[0] ===
                hintedIndex.keys[0].field
            )
          )
        )
      );
    // Try to use an index if available
    const index = naturalDirection || idIndexHint
      ? undefined
      : hintCanContribute
        ? hintedIndex
        : this.findBestIndex(
          queryForIndex,
          options,
          sink,
          !analysis.hasResidual,
          undefined,
        );
    if (index) {
      const indexKeys = await index.findKeysForQueryAsync(queryForIndex, sink, options);
      // If findKeysForQuery returns empty array, index can't be used (missing required fields)
      if (indexKeys.length > 0) {
        const idsSet = new Set<string>();
        
        // Collect all matching IDs from index
        const entryFilesRead = indexKeys.length;
        const keyLookupStartMs = Date.now();
        const candidates = await index.findCandidatesForKeys(indexKeys, sink);
        const indexOptions = analysis.hasResidual
          ? { ...options, limit: undefined }
          : options;
        const prepared = index.prepareCandidates(candidates, queryForIndex, indexOptions);
        const candidateIds = prepared.ids.length;
        prepared.ids.forEach(id => idsSet.add(id));
        sink?.onTimingPart('indexEntryRead', Date.now() - keyLookupStartMs, entryFilesRead);

        sink?.onIndexEntriesRead(index.name, entryFilesRead, candidateIds, idsSet.size);
        sink?.onPlanWinner('INDEX_LOOKUP', index.name, undefined, index.stats);
        sink?.onIndexPredicates(
          index.appliedPredicates(queryForIndex, prepared.finalFieldFiltered),
          index.selectedIndexEffectContext(indexKeys, prepared.finalFieldFiltered),
        );
        const sortFields = Object.keys(options?.sort ?? {});
        const hasSort = sortFields.length > 0;
        const skip = options?.skip ?? 0;
        const canSkipCandidates = skip > 0 &&
          !analysis.hasResidual &&
          QueryOptimizer.hasExactIndexProof(
            queryForIndex,
            index.appliedPredicates(
              queryForIndex,
              prepared.finalFieldFiltered,
            ),
            index.selectedIndexEffectContext(
              indexKeys,
              prepared.finalFieldFiltered,
            ),
          ) &&
          (!hasSort || prepared.ordered);
        const keys = Array.from(idsSet).slice(canSkipCandidates ? skip : 0);
        if (canSkipCandidates && options) options.skip = 0;
        const selectedKeys = new Set(keys);
        const loadDefault = async () => this.documents.filter(doc => 
          doc._id !== undefined && selectedKeys.has(String(doc._id))
        ) as WithId<T>[];

        if (loadDocuments) {
          return loadDocuments({
            keys,
            mode: 'indexLookup',
            canUseKeysAsResult: false,
            indexName: index.name,
            loadDefault,
          });
        }

        return loadDefault();
      }
    }

    if (idIndexHint) {
      sink?.onPlanWinner('INDEX_LOOKUP', '_id_');
    } else {
      sink?.onPlanWinner(
        'COLLECTION_SCAN',
        undefined,
        naturalDirection
          ? `Forced natural scan direction ${naturalDirection}`
          : 'No usable index for query',
      );
    }
    const scanStartedAtMs = Date.now();
    const idIndexDirection = options?.sort?._id === -1 ? -1 : 1;
    const reverseScan = naturalDirection === -1 ||
      (idIndexHint && idIndexDirection === -1);
    const scanDocs = (
      reverseScan
        ? [...this.documents].reverse()
        : idIndexHint
          ? [...this.documents].sort((left, right) =>
              String(left._id).localeCompare(String(right._id)))
          : this.documents
    ) as WithId<T>[];
    const scanKeys = scanDocs.map(doc => `${doc._id}`);
    const docs = loadDocuments
      ? await loadDocuments({
        keys: scanKeys,
        mode: 'scan',
        canUseKeysAsResult: false,
        loadDefault: async () => scanDocs,
      })
      : scanDocs;
    sink?.onTimingPart('scan', Date.now() - scanStartedAtMs, docs.length);
    return Promise.resolve(docs);
  }

  async iterateCandidates(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    readOptions?: import('../index').CandidateReadOptions,
  ) {
    if (readOptions?.keysOnly) {
      return toCancellableIterable(
        await this.materializeCandidates(query, options, sink, async request => {
          if (!request.canUseKeysAsResult) {
            return request.loadDefault();
          }
          return request.keys.map(_id => ({ _id } as WithId<T>));
        }, readOptions),
      );
    }
    return toCancellableIterable(
      await this.materializeCandidates(query, options, sink, undefined, readOptions),
    );
  }

  async findIndexedIntersection(
    outerQuery: Record<string, any>,
    necessaryQueries: Record<string, any>[],
  ): Promise<{
    matchedIds: Set<string>;
    candidateIds: Set<string>;
  } | undefined> {
    this.checkClosure();
    const outerAnalysis = QueryOptimizer.analyze(outerQuery);
    if (outerAnalysis.hasResidual) return undefined;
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
    this.checkClosure();
    const selected = new Set(ids);
    return this.documents.filter(doc =>
      doc._id !== undefined && selected.has(String(doc._id))
    ) as WithId<T>[];
  }

  /**
   * Deletes a document by _id.
   * @param id Document _id
   */
  async deleteOne(doc: WithId<T>): Promise<void> {
    this.checkClosure();
    const idx = this.documents.findIndex(d => d._id?.toString() === doc._id?.toString());
    if (idx === -1) return;
    const [removed] = this.documents.splice(idx, 1);
  }

  /**
   * Loads a document by _id with an ETag for conditional writes.
   * For memory backend, we generate a stable ETag from the document content hash.
   * @param id Document _id
   * @returns { doc, etag } or null if not found
   */
  private async loadRecordWithETag(id: any): Promise<{ doc: WithId<T>; etag: string } | null> {
    this.checkClosure();
    const doc = this.documents.find(d => d._id?.toString() === id?.toString());
    if (!doc) {
      return null;
    }
    // For memory store, generate a stable ETag based on JSON hash
    const etag = Buffer.from(JSON.stringify(doc)).toString('base64').substring(0, 32);
    return { doc: { ...doc }, etag };
  }

  /**
   * Generic replaceOne - store implementation without conditional write semantics.
   */
  async replaceOne(filter: Record<string, any>, doc: Record<string, any>): Promise<void> {
    this.checkClosure();
    const idx = this.documents.findIndex(d => d._id === (filter._id ?? doc._id));
    if (idx !== -1) {
      this.documents[idx] = { ...doc } as WithId<T> & { [key: string]: any };
    } else {
      this.documents.push({ ...doc } as WithId<T> & { [key: string]: any });
    }
  }

  async close() {
    this.closed = true;
  }

  isClosed() {
    return this.closed;
  }


  async createIndex(name: string, keys: { field: string, order: 1 | -1 | 'text' }[], options?: CreateIndexOptions): Promise<CollectionIndex> {
    this.checkClosure();
    const existing = this.indexes.get(name);
    if (existing) {
      validateExistingIndex(existing, keys, options);
      if (options?.finalFieldUnsafe !== undefined) existing.finalFieldUnsafe = options.finalFieldUnsafe;
      return existing;
    }
    const index = new MemoryCollectionIndex(name, keys, options?.unique === true);
    index.finalFieldUnsafe = options?.finalFieldUnsafe;
    index.markDocumentCoverageComplete();
    // Add all current documents to the index
    for (const doc of this.documents) {
      await index.addDocument(doc);
    }
    index.recordBuildStats(this.documents.length);
    this.indexes.set(name, index);
    this.lastIndexInstance = index;
    return index;
  }

  /**
   * Get an index by name (for testing only)
   */
  getIndex(name: string): MemoryCollectionIndex | undefined {
    return this.indexes.get(name);
  }

  async updateOne(
    id: any,
    applyUpdate: (current: WithId<T>) => WithId<T>,
    validateFilter?: (doc: WithId<T>) => boolean,
    _expected?: WithId<T>,
  ): Promise<void> {
    const MAX_RETRIES = 3;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const recordWithETag = await this.loadRecordWithETag(id);
      if (!recordWithETag) {
        throw new MongoServerError(`Document with _id ${id} not found`);
      }

      const { doc, etag } = recordWithETag;

      // Validate filter if provided
      if (validateFilter && !validateFilter(doc)) {
        throw new MongoServerError(`Document with _id ${id} does not match filter after reload`);
      }

      const updatedDoc = applyUpdate(doc);

      // For memory store, check if ETag is still valid (document hasn't changed)
      const currentDoc = this.documents.find(d => d._id?.toString() === id?.toString());
      const currentETag = currentDoc 
        ? Buffer.from(JSON.stringify(currentDoc)).toString('base64').substring(0, 32)
        : null;

      if (currentETag !== etag) {
        // ETag mismatch - document was modified between load and update
        if (attempt < MAX_RETRIES - 1) {
          continue; // Retry: reload and reapply
        } else {
          throw new MongoServerError(
            `Failed to update document after ${MAX_RETRIES} attempts due to conflicting updates. Please try again.`
          );
        }
      }

      // Update the document
      const idx = this.documents.findIndex(d => d._id?.toString() === id?.toString());
      if (idx !== -1) {
        this.documents[idx] = { ...updatedDoc } as WithId<T> & { [key: string]: any };
        return; // Success
      } else {
        throw new MongoServerError(`Document with _id ${id} not found`);
      }
    }

    throw new MongoServerError(`Failed to update document after ${MAX_RETRIES} attempts`);
  }

  async insertOne(id: any, doc: WithId<T>): Promise<void> {
    this.checkClosure();
    // Check if document with this _id already exists
    const existing = this.documents.find(d => d._id?.toString() === id?.toString());
    if (existing) {
      throw new DuplicateKeyError(
        `E11000 duplicate key error collection: ${this.name} index: _id_ dup key: { _id: ${id} }`
      );
    }
    // Insert new document
    this.documents.push({ ...doc } as WithId<T> & { [key: string]: any });
  }

  async dropIndex(name: string): Promise<void> {
    this.checkClosure();
    if (name === '_id_') throw new MongoInvalidArgumentError('Cannot drop the _id index');
    this.indexes.delete(name);
  }
}
