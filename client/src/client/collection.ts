import { MongoInvalidArgumentError } from '../errors.js';
import { normalizeIndexKeys, type CollectionStore } from '../repository/index';
import type {
  CreateIndexOptions,
  FindCursor,
  IndexDefinition,
  OptionalUnlessRequiredId,
  WithId,
} from '../types';
import type { ExplainResult, ExplainVerbosity } from './explain';
import { CollectionSearch } from './search/collection';
import type {
  CountDocumentsOptions,
  EstimatedDocumentCountOptions,
  FindOptions,
} from './search/types';
import { CollectionWrite } from './write/collection';
import type {
  BulkWriteOperation,
  BulkWriteOptions,
  BulkWriteResult,
  DeleteManyResult,
  DeleteOptions,
  DeleteResult,
  FindOneAndDeleteOptions,
  FindOneAndReplaceOptions,
  FindOneAndUpdateOptions,
  InsertManyOptions,
  InsertOneOptions,
  InsertManyResult,
  InsertOneResult,
  ReplaceOptions,
  ReplaceResult,
  UpdateOptions,
  UpdateResult,
} from './write/types';
import { serializeStoreWrite } from './write/write';

export type {
  CountDocumentsOptions,
  EstimatedDocumentCountOptions,
  FindOptions,
} from './search/types';
export type {
  BulkWriteOperation,
  BulkWriteOptions,
  BulkWriteResult,
  DeleteManyResult,
  DeleteOptions,
  DeleteResult,
  FindOneAndDeleteOptions,
  FindOneAndReplaceOptions,
  FindOneAndUpdateOptions,
  InsertManyOptions,
  InsertOneOptions,
  InsertManyResult,
  InsertOneResult,
  ReplaceOptions,
  ReplaceResult,
  UpdateOptions,
  UpdateResult,
} from './write/types';

export class SengoCollection<T> {
  name: string;
  store: CollectionStore<T>;

  private readonly search: CollectionSearch<T>;
  private readonly writes: CollectionWrite<T>;

  constructor(name: string, store: CollectionStore<T>) {
    this.name = name;
    this.store = store;
    this.search = new CollectionSearch(this);
    this.writes = new CollectionWrite(this, this.search);
  }

  bulkWrite(
    operations: BulkWriteOperation<T>[],
    options?: BulkWriteOptions,
  ): Promise<BulkWriteResult> {
    return this.writes.bulkWrite(operations, options);
  }

  find(
    query: Record<string, any>,
    options: FindOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<WithId<T>[]>>;
  find(query: Record<string, any>, options?: FindOptions): FindCursor<WithId<T>>;
  find(query: Record<string, any>, options?: FindOptions): any {
    return this.search.find(query, options);
  }

  findOne(
    query: Record<string, any>,
    options: FindOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<WithId<T> | null>>;
  findOne(query: Record<string, any>, options?: FindOptions): Promise<WithId<T> | null>;
  findOne(query: Record<string, any>, options?: FindOptions): any {
    return this.search.findOne(query, options);
  }

  countDocuments(
    filter: Record<string, any>,
    options: CountDocumentsOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<number>>;
  countDocuments(
    filter?: Record<string, any>,
    options?: CountDocumentsOptions,
  ): Promise<number>;
  countDocuments(
    filter: Record<string, any> = {},
    options?: CountDocumentsOptions,
  ): any {
    return this.search.countDocuments(filter, options);
  }

  estimatedDocumentCount(
    _options?: EstimatedDocumentCountOptions,
  ): Promise<number> {
    return this.store.estimatedDocumentCount();
  }

  distinct(
    field: keyof T | string,
    filter: Record<string, any> = {},
  ): Promise<unknown[]> {
    return this.search.distinct(field, filter);
  }

  insertOne(
    doc: OptionalUnlessRequiredId<T>,
    options: InsertOneOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<InsertOneResult<T>>>;
  insertOne(
    doc: OptionalUnlessRequiredId<T>,
    options?: InsertOneOptions,
  ): Promise<InsertOneResult<T>>;
  insertOne(
    doc: OptionalUnlessRequiredId<T>,
    options?: InsertOneOptions,
  ): Promise<InsertOneResult<T> | ExplainResult<InsertOneResult<T>>> {
    return this.writes.insertOne(doc, options);
  }

  insertMany(
    documents: Record<string, any>[],
    options: InsertManyOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<InsertManyResult>>;
  insertMany(
    documents: Record<string, any>[],
    options?: InsertManyOptions,
  ): Promise<InsertManyResult>;
  insertMany(
    documents: Record<string, any>[],
    options?: InsertManyOptions,
  ): Promise<InsertManyResult | ExplainResult<InsertManyResult>> {
    return this.writes.insertMany(documents, options);
  }

  updateOne(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: UpdateOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<UpdateResult>>;
  updateOne(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: UpdateOptions,
  ): Promise<UpdateResult>;
  updateOne(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: UpdateOptions,
  ): Promise<UpdateResult | ExplainResult<UpdateResult>> {
    return this.writes.updateOne(filter, update, options);
  }

  updateMany(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: UpdateOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<UpdateResult>>;
  updateMany(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: UpdateOptions,
  ): Promise<UpdateResult>;
  updateMany(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: UpdateOptions,
  ): Promise<UpdateResult | ExplainResult<UpdateResult>> {
    return this.writes.updateMany(filter, update, options);
  }

  findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: FindOneAndUpdateOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<WithId<T> | null>>;
  findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: FindOneAndUpdateOptions,
  ): Promise<WithId<T> | null>;
  findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: FindOneAndUpdateOptions,
  ): Promise<WithId<T> | null | ExplainResult<WithId<T> | null>> {
    return this.writes.findOneAndUpdate(filter, update, options);
  }

  replaceOne(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options: ReplaceOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<ReplaceResult>>;
  replaceOne(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options?: ReplaceOptions,
  ): Promise<ReplaceResult>;
  replaceOne(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options?: ReplaceOptions,
  ): Promise<ReplaceResult | ExplainResult<ReplaceResult>> {
    return this.writes.replaceOne(filter, replacement, options);
  }

  findOneAndReplace(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options: FindOneAndReplaceOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<WithId<T> | null>>;
  findOneAndReplace(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options?: FindOneAndReplaceOptions,
  ): Promise<WithId<T> | null>;
  findOneAndReplace(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options?: FindOneAndReplaceOptions,
  ): Promise<WithId<T> | null | ExplainResult<WithId<T> | null>> {
    return this.writes.findOneAndReplace(filter, replacement, options);
  }

  deleteOne(
    filter: Record<string, any>,
    options: DeleteOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<DeleteResult>>;
  deleteOne(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteResult>;
  deleteOne(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteResult | ExplainResult<DeleteResult>> {
    return this.writes.deleteOne(filter, options);
  }

  findOneAndDelete(
    filter: Record<string, any>,
    options: FindOneAndDeleteOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<WithId<T> | null>>;
  findOneAndDelete(
    filter: Record<string, any>,
    options?: FindOneAndDeleteOptions,
  ): Promise<WithId<T> | null>;
  findOneAndDelete(
    filter: Record<string, any>,
    options?: FindOneAndDeleteOptions,
  ): Promise<WithId<T> | null | ExplainResult<WithId<T> | null>> {
    return this.writes.findOneAndDelete(filter, options);
  }

  deleteMany(
    filter: Record<string, any>,
    options: DeleteOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<DeleteManyResult>>;
  deleteMany(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteManyResult>;
  deleteMany(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteManyResult | ExplainResult<DeleteManyResult>> {
    return this.writes.deleteMany(filter, options);
  }

  async dropIndex(name: string): Promise<void> {
    return this.store.dropIndex(name);
  }

  async createIndex(
    keys: IndexDefinition | IndexDefinition[],
    options?: CreateIndexOptions,
  ): Promise<string> {
    const normalizedKeys = normalizeIndexKeys(keys);
    if (options?.finalFieldUnsafe !== undefined) {
      if (typeof options.finalFieldUnsafe !== 'boolean') {
        throw new MongoInvalidArgumentError('finalFieldUnsafe must be a boolean');
      }
      if (normalizedKeys.length < 2) {
        throw new MongoInvalidArgumentError(
          'finalFieldUnsafe is only valid for compound indexes',
        );
      }
    }
    if (options?.idOrderingUnsafe !== undefined) {
      if (typeof options.idOrderingUnsafe !== 'boolean') {
        throw new MongoInvalidArgumentError('idOrderingUnsafe must be a boolean');
      }
      if (
        normalizedKeys.length !== 1 ||
        normalizedKeys[0].field !== '_id' ||
        normalizedKeys[0].order !== 1
      ) {
        throw new MongoInvalidArgumentError(
          'idOrderingUnsafe is only valid for the _id index',
        );
      }
      if (options.unique !== undefined) {
        throw new MongoInvalidArgumentError(
          'unique cannot be configured on the _id index',
        );
      }
      return serializeStoreWrite(this.store, async () => {
        await this.store.setIdOrderingUnsafe(options.idOrderingUnsafe!);
        return '_id_';
      });
    }

    const fields = normalizedKeys
      .map(({ field, order }) => `${field}_${order}`)
      .join('_');
    return serializeStoreWrite(this.store, async () => {
      await this.store.createIndex(fields || 'default_index', normalizedKeys, options);
      return fields || 'default_index';
    });
  }

  async listIndexes(): Promise<Array<{
    v: number;
    key: Record<string, number>;
    name: string;
    unique?: true;
    idOrderingUnsafe?: boolean;
    finalFieldUnsafe?: boolean;
  }>> {
    const indexes: Array<{
      v: number;
      key: Record<string, number>;
      name: string;
      unique?: true;
      idOrderingUnsafe?: boolean;
      finalFieldUnsafe?: boolean;
    }> = [];
    const idOrderingUnsafe = await this.store.getIdOrderingUnsafe();

    indexes.push({
      v: 2,
      key: { _id: 1 },
      name: '_id_',
      ...(idOrderingUnsafe !== undefined ? { idOrderingUnsafe } : {}),
    });

    for (const [name, index] of await this.store.getIndexes()) {
      const key: Record<string, number> = {};
      for (const { field, order } of index.keys) {
        key[field] = order as number;
      }
      indexes.push({
        v: 2,
        key,
        name,
        ...(index.unique ? { unique: true as const } : {}),
        ...(index.finalFieldUnsafe !== undefined
          ? { finalFieldUnsafe: index.finalFieldUnsafe }
          : {}),
      });
    }

    return indexes;
  }
}
