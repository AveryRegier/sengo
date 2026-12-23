import type { CandidateLoadDocuments, CollectionStore } from '../index';
import { ObjectId } from 'bson';
import type { CollectionIndex } from '../collectionIndex';
import { BaseCollectionIndex, validateExistingIndex } from '../collectionIndex';
import { MongoClientClosedError, MongoInvalidArgumentError, MongoServerError, DuplicateKeyError } from '../../errors.js';
import { CreateIndexOptions, FindCursor, WithId } from '../../types';
import { ExplainSink } from '../../client/explain';
import { QueryOptimizer } from '../../client/queryOptimizer';

export class MemoryCollectionIndex extends BaseCollectionIndex implements CollectionIndex {
  private entries: Map<string, any> = new Map(); // Map from index key to IndexEntry

  constructor(name: string, keys: { field: string; order: 1 | -1 | 'text' }[], unique = false) {
    super(name, keys, unique);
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
  ): Promise<string[]> {
    const lookupFields = this.keys.length > 1 ? this.keys.slice(0, -1) : this.keys;
    if (!lookupFields.some(({ field }) => this.requiresIndexKeyEnumeration(query[field]))) {
      return this.findKeysForQuery(query, sink);
    }
    const keys = [...this.entries.keys()].filter(key => this.entryKeyMatchesQuery(key, query));
    sink?.onIndexKeys(this.name, keys.length);
    return keys;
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
  private findBestIndex(query: Record<string, any>, options?: any, sink?: ExplainSink): MemoryCollectionIndex | undefined {
    let bestIndex: MemoryCollectionIndex | undefined;
    let bestScore = 0;
    for (const index of this.indexes.values()) {
      const score = index.scoreForQuery(query, options, sink);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    return bestIndex;
  }

  async findCandidates(query: Record<string, any>, options?: any, sink?: ExplainSink, _loadDocuments?: CandidateLoadDocuments<T>): Promise<WithId<T>[]> {
    this.checkClosure();
    const loadDocuments = _loadDocuments;
    const analysis = QueryOptimizer.analyze(query);
    const queryForIndex = analysis.indexQuery;
    
    // Try to use an index if available
    const index = this.findBestIndex(queryForIndex, options, sink);
    if (index) {
      const indexKeys = await index.findKeysForQueryAsync(queryForIndex, sink);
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
        sink?.onPlanWinner('INDEX_LOOKUP', index.name);
        sink?.onIndexPredicates(index.appliedPredicates(queryForIndex, prepared.finalFieldFiltered));
        const keys = Array.from(idsSet);
        const loadDefault = async () => this.documents.filter(doc => 
          doc._id !== undefined && idsSet.has(String(doc._id))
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

    sink?.onPlanWinner('COLLECTION_SCAN', undefined, 'No usable index for query');
    const scanStartedAtMs = Date.now();
    const scanDocs = this.documents.map(a => a) as WithId<T>[];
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
    // Add all current documents to the index
    for (const doc of this.documents) {
      await index.addDocument(doc);
    }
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

  async updateOne(id: any, applyUpdate: (current: WithId<T>) => WithId<T>, validateFilter?: (doc: WithId<T>) => boolean): Promise<void> {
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

class ConsumingArrayCursor<T> implements FindCursor<T> {
  private _docs: T[];
  private _index: number;
  private _closed: boolean;

  constructor(docs: T[]) {
    this._docs = docs;
    this._index = 0;
    this._closed = false;
  }

  /**
   * Returns the next document in the cursor, or null if exhausted.
   */
  async next(): Promise<T | null> {
    if (this._closed) throw new Error('Cursor is closed');
    if (this._index < this._docs.length) {
      return this._docs[this._index++];
    }
    return null;
  }

  /**
   * Returns all remaining documents as an array.
   */
  async toArray(): Promise<T[]> {
    if (this._closed) throw new Error('Cursor is closed');
    const remaining = this._docs.slice(this._index);
    this._index = this._docs.length;
    return remaining;
  }

  /**
   * Closes the cursor.
   */
  async close(): Promise<void> {
    this._closed = true;
  }

  /**
   * Returns true if there are more documents.
   */
  async hasNext(): Promise<boolean> {
    return !this._closed && this._index < this._docs.length;
  }

  /**
   * For async iteration: for await (const doc of cursor) { ... }
   */
  async *[Symbol.asyncIterator](): AsyncGenerator<any, void, unknown> {
    let doc;
    while ((doc = await this.next()) !== null) {
      yield doc;
    }
  }
}
