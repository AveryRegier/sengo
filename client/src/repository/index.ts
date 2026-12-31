import { FindOptions } from '../client/search/types';
import { ExplainSink } from '../client/explain';
import { CreateIndexOptions, FindCursor, Order, WithId } from '../types';
import { CollectionIndex } from './collectionIndex';
import { MemoryStore } from './memory/index';
import { S3Store } from './s3/index';
import type { CancellableAsyncIterable } from '../util/cancellableIterator';

// Export memory and S3 stores
export { MemoryStore, MemoryCollectionStore } from './memory/index';
export { S3Store, S3CollectionStore, S3CollectionIndex } from './s3/index';
export type { CollectionIndex } from './collectionIndex';
export * from './collectionIndex';


export type NormalizedIndexKeyRecord = { field: string, order: Order };

export type CandidateLoadMode = 'idLookup' | 'indexLookup' | 'scan';

export type CandidateLoadRequest<T> = {
  keys: string[];
  mode: CandidateLoadMode;
  canUseKeysAsResult: boolean;
  indexName?: string;
  loadDefault: () => Promise<WithId<T>[]>;
};

export type CandidateLoadDocuments<T> = (request: CandidateLoadRequest<T>) => Promise<WithId<T>[]>;

export type CandidateReadOptions = {
  forceIndexEntryRefresh?: boolean;
};

export type CandidatePlanMetadata = {
  mode: CandidateLoadMode;
  canUseKeysAsResult: boolean;
  indexName?: string;
};

export interface CollectionStore<T> {
  getIndexes(): Promise<Map<string, CollectionIndex>>;
  getIdOrderingUnsafe(): Promise<boolean | undefined>;
  setIdOrderingUnsafe(unsafe: boolean): Promise<void>;
  close(): Promise<void>;
  createIndex(name: string, keys: NormalizedIndexKeyRecord[], options?: CreateIndexOptions): Promise<CollectionIndex>;
  deleteOne(doc: WithId<T>): Promise<void>;
  dropIndex(name: string): Promise<void>;
  estimatedDocumentCount(): Promise<number>;
  findCandidates(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    loadDocuments?: CandidateLoadDocuments<T>,
    readOptions?: CandidateReadOptions,
  ): Promise<WithId<T>[]>
  iterateCandidates(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    readOptions?: CandidateReadOptions,
  ): Promise<CancellableAsyncIterable<WithId<T>>>;
  findIndexedIntersection(
    outerQuery: Record<string, any>,
    necessaryQueries: Record<string, any>[],
  ): Promise<{
    matchedIds: Set<string>;
    candidateIds: Set<string>;
  } | undefined>;
  findByIds(ids: Iterable<string>): Promise<WithId<T>[]>;
  isClosed(): boolean;
  replaceOne(filter: Record<string, any>, doc: Record<string, any>): Promise<void>;
  insertOne(id: any, doc: WithId<T>): Promise<void>;
  updateOne(
    id: any,
    applyUpdate: (current: WithId<T>) => WithId<T>,
    validateFilter?: (doc: WithId<T>) => boolean,
    expected?: WithId<T>,
  ): Promise<void>;
}


export interface DbStore {
  readonly name: string;
  collection<T>(name: string): CollectionStore<T>;
  close(): Promise<void>;
  isClosed(): boolean;
}

export function createRepository(name: string): DbStore {
  if (name !== 'memory') {
    return new S3Store(name);
  } else {
    return new MemoryStore();
  }
}
