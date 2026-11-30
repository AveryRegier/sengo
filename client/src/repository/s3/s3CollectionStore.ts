import { MongoClientClosedError, MongoInvalidArgumentError, MongoServerError, MongoNetworkError, MongoWriteOutcomeUnknownError, DuplicateKeyError, PreconditionFailedError } from '../../errors.js'; // Import MongoDB error classes
// (stray dropIndex removed, now only in class body)
import type { CollectionIndex } from '../collectionIndex';
import { S3CollectionIndex } from './s3CollectionIndex';
import type { CandidateLoadDocuments, CollectionStore } from '../';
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
import { sort } from '../../util/sort.js';
import { getOperator } from '../../client/expr/index.js';
import { getQueryForIndex, matchesDocument } from '../../client/queryFilter.js';

export interface S3CollectionStoreOptions {
  region?: string;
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

    this.s3 = new S3Client(s3Config);
  }

  async getIndexes(): Promise<Map<string, CollectionIndex>> {
    await this.ensureIndexesLoaded();
    return Promise.resolve(this.loadedIndexes) as Promise<Map<string, CollectionIndex>>;
  }

  async dropIndex(name: string): Promise<void> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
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

  private async listObjectKeys(prefix: string, delimiter?: string): Promise<string[]> {
    const keys: string[] = [];
    const tokens = new Set<string>();
    let continuationToken: string | undefined;
    do {
      const args = {
        Bucket: this.bucket,
        Prefix: prefix,
        ...(delimiter !== undefined ? { Delimiter: delimiter } : {}),
        ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
      };
      getLogger().debug('Listing objects from S3', { command: 'listObjectsV2', args });
      let page;
      try {
        page = await this.s3.send(new ListObjectsV2Command(args));
      } catch (error) {
        if (continuationToken !== undefined && error instanceof Error && error.name === 'NoSuchBucket') {
          throw new MongoServerError('S3 bucket disappeared during a paginated listing', { cause: error });
        }
        throw error;
      }
      for (const object of page.Contents ?? []) {
        if (!object.Key) throw new MongoServerError('S3 listing returned an object without a key');
        keys.push(object.Key);
      }
      if (!page.IsTruncated) break;
      const next = page.NextContinuationToken;
      if (!next || tokens.has(next)) {
        throw new MongoServerError('S3 listing returned a missing or repeated continuation token');
      }
      tokens.add(next);
      continuationToken = next;
    } while (true);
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
    return `${this.collection}/data/${id}.json`;
  }

  /**
   * Find the best matching index for the query.
   * Uses the index scoring logic from the base class.
   * Prefers indexes that match both query fields and sort fields.
   */
  private findBestIndex(query: Record<string, any>, options?: FindOptions, sink?: ExplainSink): S3CollectionIndex | undefined {
    let bestIndex: S3CollectionIndex | undefined;
    let bestScore = 0;
    for (const index of this.loadedIndexes.values()) {
      const score = index.scoreForQuery(query, options, sink);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    return bestIndex;
  }

  public async findCandidates(query: Record<string, any>, options?: FindOptions, sink?: ExplainSink, loadDocuments?: CandidateLoadDocuments<T>): Promise<WithId<T>[]> {
    if (this.closed) throw new MongoClientClosedError('Store is closed');
    let queryForIndex = getQueryForIndex(query);
    if (query._id !== undefined && query._id !== null) {
      const ids: string[] = [];
      if (query._id.$in) {
        query._id.$in.forEach((v: string) => ids.push(v));
      } else {
        ids.push(query._id);
      }
      const keys = ids.map(this.id2key.bind(this));
      return this.materializeCandidates(keys, 'idLookup', loadDocuments, false);
    }
    
    await this.ensureIndexesLoaded();
    queryForIndex = combineOrConditions(queryForIndex);
    const indexLookupStartedAtMs = Date.now();
    const index = this.findBestIndex(queryForIndex, options, sink);
    addContext("index", index ? index.name : "none");
    if (index) {
      const indexKeyValues = index.findKeysForQuery(queryForIndex, sink);
      // If findKeysForQuery returns empty array, index can't be used (missing required fields)
      if (indexKeyValues.length > 0) {
        // Build index options including filters for the final indexed field if present in query
        const indexOptions: any = this.buildIndexOptions(options, index, queryForIndex);
        let filterBeforeLimit = false;
        if (indexOptions.limit > 0) {
          if (this.canLimitAtIndex(index, queryForIndex, options, query.$and !== undefined)) {
            sink?.onSortLimit(false, false, true, 'limit served by index ordering');
          } else {
            filterBeforeLimit = Object.keys(options?.sort ?? {}).length === 0;
            delete indexOptions.limit;
          }
        }
        
        const allIds = await Promise.all(indexKeyValues.map(async key => {
            const ids = await index.findIdsForKey(key, indexOptions, sink);
            return ids;
          })).then(arrays => arrays.flat());
        const set = Array.from(new Set<string>(allIds)); // deduplicate
        sink?.onTimingPart('indexKeyLookup', Date.now() - indexLookupStartedAtMs, indexKeyValues.length);
        sink?.onIndexEntriesRead(index.name, indexKeyValues.length, allIds.length, set.length);
        sink?.onPlanWinner('INDEX_LOOKUP', index.name);
        if (filterBeforeLimit && options?.limit !== undefined) {
          sink?.onSortLimit(false, false, true, 'limit served after incremental filtering');
          const matches: WithId<T>[] = [];
          for (const id of set) {
            const docs = await this.materializeCandidates(
              [this.id2key(id)], 'indexLookup', loadDocuments, false, index.name,
            );
            for (const doc of docs) {
              if (matchesDocument(doc, query)) matches.push(doc);
            }
            if (matches.length >= options.limit) break;
          }
          return matches;
        }
        return this.materializeCandidates(
          set.map(this.id2key.bind(this)),
          'indexLookup',
          loadDocuments,
          this.canUseKeysAsResult(index, queryForIndex, query.$and !== undefined),
          index.name,
        ).then(docs => {
          return sort<WithId<T>>(indexOptions?.sort || {})(docs);
        });
      }
    }
    sink?.onPlanWinner('COLLECTION_SCAN', undefined, 'No usable index for query');
    return this.scan(sink, loadDocuments);
  }

  private async materializeCandidates(
    keys: string[],
    mode: 'idLookup' | 'indexLookup' | 'scan',
    loadDocuments: CandidateLoadDocuments<T> | undefined,
    canUseKeysAsResult: boolean,
    indexName?: string,
  ): Promise<WithId<T>[]> {
    const loadDefault = () => this.loadTheseDocuments<T>(keys);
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
      if (!supportsLookupValue(query[key.field])) {
        return false;
      }
    }

    if (index.keys.length > 1) {
      const finalField = index.keys[index.keys.length - 1].field;
      if (query[finalField] !== undefined && !supportsIndexedComparison(query[finalField])) {
        return false;
      }
    }

    return true;
  }

  private canLimitAtIndex(
    index: S3CollectionIndex,
    query: Record<string, any>,
    options?: FindOptions,
    requiresPostLoadFilter = false,
  ): boolean {
    if (requiresPostLoadFilter || !this.canUseKeysAsResult(index, query)) return false;

    const lookupKeys = index.keys.length > 1 ? index.keys.slice(0, -1) : index.keys;
    for (const key of lookupKeys) {
      const value = query[key.field];
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const operators = Object.keys(value);
        if (operators.length !== 1 || !['$eq', '$in'].includes(operators[0])) return false;
      }
    }

    const sortFields = Object.keys(options?.sort ?? {});
    if (sortFields.length > 1) return false;
    const finalField = index.keys[index.keys.length - 1].field;
    if (sortFields.length === 1 && sortFields[0] !== '_id' && sortFields[0] !== finalField) return false;
    if (sortFields[0] === '_id' && index.keys.length > 1 && query[finalField] !== undefined) return false;
    return true;
  }

  private buildIndexOptions(options: FindOptions | undefined, index: S3CollectionIndex, queryForIndex: Record<string, any>) {
    const indexOptions: any = { ...options };
    if (index.keys.length > 1) {
      const finalField = index.keys[index.keys.length - 1].field;
      if (queryForIndex[finalField] !== undefined) {
        // Add the final field filter to options so IndexEntry.toArray can filter
        indexOptions[finalField] = typeof queryForIndex[finalField] === 'object'
          ? queryForIndex[finalField]
          : { $eq: queryForIndex[finalField] };
      }
    }
    return indexOptions;
  }

  private async loadRecordByKey(key: string): Promise<WithId<T> | null> {
    try {
      const args = {
        Bucket: this.bucket,
        Key: key,
      };
      getLogger().debug(`Fetching document from S3`, { command: "getObject", args });
      const result = await this.s3.send(new GetObjectCommand(args));
      if (!result || !result.Body) return null; //throw Object.assign(new MongoServerError('Not found'), { name: 'NoSuchKey' });
      const data = await getBodyAsString(result);
      return JSON.parse(data);
    } catch (err: any) {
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
  private async scan(sink?: ExplainSink, loadDocuments?: CandidateLoadDocuments<T>): Promise<WithId<T>[]> {
    const prefix = `${this.collection}/data/`;
    const scanStartedAtMs = Date.now();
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

    const docs = await this.materializeCandidates(keys, 'scan', loadDocuments, false);
    sink?.onTimingPart('scan', Date.now() - scanStartedAtMs, docs.length);
    return docs;
  }

  async createIndex(name: string, keys: { field: string, order: 1 | -1 | 'text' }[], options?: CreateIndexOptions): Promise<CollectionIndex> {
    if (this.closed) throw new Error('Store is closed');
    await this.ensureIndexesLoaded();
    const index = { name, keys, ...(options?.unique === true ? { unique: true } : {}) };
    const s3Index = new S3CollectionIndex(name, keys, {
      s3: this.s3,
      collectionName: this.collection,
      bucket: this.bucket,
      unique: options?.unique,
    });
    // Expose last created index instance for test synchronization
    (this as any).lastIndexInstance = s3Index;

    try {
      const allDocs = await this.scan();
      for (const doc of allDocs) {
        await s3Index.addDocument(doc);
      }
      await s3Index.flush();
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
        const indexName = meta.name;
        const indexKeys = meta.keys;
        const unique = meta.unique === true;
        if (!this.loadedIndexes.has(indexName)) {
          this.loadedIndexes.set(indexName, new S3CollectionIndex(indexName, indexKeys, {
            s3: this.s3,
            collectionName: this.collection,
            bucket: this.bucket,
            unique,
          }));
        }
      }
    }
  }

  private async loadTheseDocuments<T>(keys: string[]): Promise<WithId<T>[]> {
    return Promise.all(keys.map(async key => {
      try {
        return await this.loadRecordByKey(key);
      } catch (err: any) {
        if (err.name === 'NoSuchKey') return null; // Not found
        throw err; // Re-throw other errors
      }
    })).then(docs => docs.filter(doc => doc !== null) as WithId<T>[]);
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
    const body = JSON.stringify(doc);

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
      const doc = JSON.parse(data);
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

  async updateOne(id: any, applyUpdate: (current: WithId<T>) => WithId<T>, validateFilter?: (doc: WithId<T>) => boolean): Promise<void> {
    const MAX_RETRIES = 3;
    const logger = getLogger();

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
    const body = JSON.stringify(doc);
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

        if (stored && JSON.stringify(stored) === body) {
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

function combineOrConditions(query: Record<string, any>) {
  let queryForIndex = query;
  if (queryForIndex.$or) {
    if (Array.isArray(queryForIndex.$or)) {
      // replace with reduce so we can handle combining property values
      queryForIndex = queryForIndex.$or.reduce((acc, curr) => {
        Object.keys(curr).forEach(key => {
          const currentValue = acc[key];
          if (currentValue === undefined) {
            acc[key] = curr[key];
          } else if (
            currentValue !== null &&
            typeof currentValue === 'object' &&
            Array.isArray(currentValue.$in)
          ) {
            currentValue.$in.push(curr[key]);
          } else {
            acc[key] = { $in: [currentValue, curr[key]] };
          }
        });
        return acc;
      }, { ...queryForIndex });
    }
  }
  return queryForIndex;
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

function supportsLookupValue(value: any): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    if (Array.isArray(value.$in)) {
      return true;
    }
    return value.$eq !== undefined;
  }
  return true;
}

function supportsIndexedComparison(value: any): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (Array.isArray(value)) {
    return false;
  }
  if (typeof value !== 'object') {
    return true;
  }

  const operators = Object.entries(value).filter(([key]) => key.startsWith('$'));
  if (operators.length === 0) {
    return true;
  }

  return operators.every(([operator]) => {
    if (operator === '$or') {
      return false;
    }
    return !!getOperator(operator);
  });
}
