import { isDeepStrictEqual } from 'node:util';
import {
  MongoBulkWriteError,
  MongoClientClosedError,
  MongoInvalidArgumentError,
  MongoNotImplementedError,
  MongoServerError,
  PreconditionFailedError,
} from '../../errors.js';
import type {
  CollectionIndex,
  CollectionStore,
  IndexUpdateResult,
} from '../../repository/index';
import type { FindCursor, OptionalUnlessRequiredId, WithId } from '../../types';
import { projectDocument } from '../../util/projection';
import { createExplainSink, type ExplainResult, type ExplainVerbosity } from '../explain';
import { getLogger } from '../logger';
import type { CollectionSearch } from '../search/collection';
import type { FindOptions } from '../search/types';
import { matchesDocument } from '../search/queryFilter';
import { assertSupportedQueryOperators } from '../search/queryValidation';
import {
  hasPositionalArrayUpdate,
  positionalArrayFilterQueries,
} from './arrayUpdate';
import { BulkWriteExecutor } from './bulk';
import { insertBatch, insertDocument, normalizeInsertDocument } from './insert';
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
  InsertManyResult,
  InsertOneOptions,
  InsertOneResult,
  ReplaceOptions,
  ReplaceResult,
  UpdateOptions,
  UpdateResult,
} from './types';
import { applyUpdate, createUpsertDocument, validateUpdate } from './update';
import {
  buildReplacement,
  replacementIdFromFilter,
  validateReplacement,
} from './replace';
import { rollbackUniqueIndexes, serializeStoreWrite } from './write';

type WriteCollection<T> = {
  readonly name: string;
  readonly store: CollectionStore<T>;
  find(
    filter: Record<string, any>,
    options?: FindOptions,
  ): FindCursor<WithId<T>>;
  findOne(filter: Record<string, any>): Promise<WithId<T> | null>;
};

class StaleUpdateSnapshotError extends Error {}

type DocumentModification = {
  status: 'modified' | 'unchanged' | 'stale';
  indexUpdates: IndexUpdateResult[];
};

type IndexedPositionalCandidates = {
  matchedCount: number;
  ids: string[];
};

function validateDeleteFilter(filter: Record<string, any>): void {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) {
    throw new MongoInvalidArgumentError('filter must be a document');
  }
  assertSupportedQueryOperators(filter);
}

export class CollectionWrite<T> {
  constructor(
    private readonly collection: WriteCollection<T>,
    private readonly search: CollectionSearch<T>,
  ) {}

  async bulkWrite(
    operations: BulkWriteOperation<T>[],
    options?: BulkWriteOptions,
  ): Promise<BulkWriteResult> {
    assertSupportedWriteOptions(options);
    if (Array.isArray(operations)) {
      for (const operation of operations) {
        if (operation && typeof operation === 'object') {
          const payload = Object.values(operation)[0];
          if (
            payload &&
            typeof payload === 'object' &&
            'filter' in payload &&
            payload.filter !== null &&
            typeof payload.filter === 'object' &&
            !Array.isArray(payload.filter)
          ) {
            assertSupportedQueryOperators(
              payload.filter as Record<string, unknown>,
            );
          }
        }
      }
    }
    return new BulkWriteExecutor<T>(this).execute(
      operations,
      options?.ordered !== false,
    );
  }

  insertOne(
    doc: OptionalUnlessRequiredId<T>,
    options: InsertOneOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<InsertOneResult<T>>>;
  insertOne(
    doc: OptionalUnlessRequiredId<T>,
    options?: InsertOneOptions,
  ): Promise<InsertOneResult<T>>;
  async insertOne(
    doc: OptionalUnlessRequiredId<T>,
    options?: InsertOneOptions,
  ): Promise<InsertOneResult<T> | ExplainResult<InsertOneResult<T>>> {
    const sink = createExplainSink({
      opType: 'insertOne',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: false,
      hasLimit: false,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();
    try {
      assertSupportedWriteOptions(options);
      if (this.collection.store.isClosed()) {
        throw new MongoClientClosedError('Store is closed');
      }
      const docWithId = normalizeInsertDocument<T>(doc, 'document');
      getLogger().debug('Inserting document', { id: String(docWithId._id) });

      const outcome = await insertBatch(this.collection.store, [docWithId], true);
      if (outcome.writeErrors.length > 0) throw outcome.writeErrors[0].error;
      const result: InsertOneResult<T> = {
        acknowledged: true,
        insertedId: docWithId._id,
      };
      sink.onWriteCost(1, 0, outcome.indexEntryUpdatesCount, outcome.indexNames, 0);
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(result) ?? result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
  }

  insertMany(
    documents: Record<string, any>[],
    options: InsertManyOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<InsertManyResult>>;
  insertMany(
    documents: Record<string, any>[],
    options?: InsertManyOptions,
  ): Promise<InsertManyResult>;
  async insertMany(
    documents: Record<string, any>[],
    options?: InsertManyOptions,
  ): Promise<InsertManyResult | ExplainResult<InsertManyResult>> {
    const sink = createExplainSink({
      opType: 'insertMany',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: false,
      hasLimit: false,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();

    try {
      assertSupportedWriteOptions(options);
      if (this.collection.store.isClosed()) {
        throw new MongoClientClosedError('Store is closed');
      }
      if (!Array.isArray(documents) || documents.length === 0) {
        throw new MongoInvalidArgumentError('documents must be a non-empty array');
      }

      const docsWithIds = documents.map((doc, index) =>
        normalizeInsertDocument<T>(doc, `documents[${index}]`));
      const { result, writeErrors, indexEntryUpdatesCount, indexNames } =
        await insertBatch(this.collection.store, docsWithIds, options?.ordered !== false);
      sink.onWriteCost(
        result.insertedCount,
        0,
        indexEntryUpdatesCount,
        indexNames,
        0,
      );
      if (writeErrors.length > 0) {
        throw new MongoBulkWriteError(
          `${writeErrors.length} document(s) failed to insert`,
          { cause: writeErrors[0].error },
          { writeErrors, result },
        );
      }

      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(result) ?? result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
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
    return this.updateDocuments(filter, update, options, false);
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
    return this.updateDocuments(filter, update, options, true);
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
  async findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: FindOneAndUpdateOptions = {},
  ): Promise<WithId<T> | null | ExplainResult<WithId<T> | null>> {
    validateDocumentFilter(filter);
    validateOperatorUpdate(update, options);
    const sink = createExplainSink({
      opType: 'findOneAndUpdate',
      namespace: this.collection.name,
      verbosity: options.explain,
      hasSort: !!options.sort,
      hasLimit: true,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();
    try {
      assertSupportedWriteOptions(options);
      const operationTime = new Date();
      const outcome = await serializeStoreWrite(this.collection.store, async () => {
        const found = await this.findOneForWrite(filter, options, sink, 'findOneAndUpdate');
        if (!found) {
          if (!options.upsert) {
            return {
              result: null,
              documentWrites: 0,
              indexNames: [],
              indexEntryUpdatesCount: 0,
              indexWriteDetails: [],
            };
          }
          const inserted = createUpsertDocument(filter, update, {
            operationTime,
            arrayFilters: options.arrayFilters,
          }) as WithId<T>;
          const indexNames = await insertDocument(this.collection.store, inserted);
          return {
            result: options.returnDocument === 'after'
              ? this.returnSnapshot(inserted, filter, options)
              : null,
            documentWrites: 1,
            indexNames,
            indexEntryUpdatesCount: indexNames.length,
            indexWriteDetails: [],
          };
        }

        const updated = applyUpdate(found, update, {
          operationTime,
          filter,
          arrayFilters: options.arrayFilters,
        });
        const indexes = await this.collection.store.getIndexes();
        const modification = await this.updateDocument(
          found,
          filter,
          update,
          indexes,
          operationTime,
          options.arrayFilters,
        );
        const modified = modification.status === 'modified';
        const indexUpdates = modification.indexUpdates;
        return {
          result: this.returnSnapshot(
            options.returnDocument === 'after' ? updated : found,
            filter,
            options,
          ),
          documentWrites: modified ? 1 : 0,
          indexNames: indexUpdates.map(update => update.indexName),
          indexEntryUpdatesCount: indexUpdates.reduce(
            (count, update) => count + update.entryKeys.length,
            0,
          ),
          indexWriteDetails: explainIndexWriteDetails(
            this.collection.name,
            indexUpdates,
          ),
        };
      });
      sink.onWriteCost(
        outcome.documentWrites,
        0,
        outcome.indexEntryUpdatesCount,
        outcome.indexNames,
        0,
        outcome.indexWriteDetails,
      );
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(outcome.result) ?? outcome.result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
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
  async replaceOne(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options?: ReplaceOptions,
  ): Promise<ReplaceResult | ExplainResult<ReplaceResult>> {
    const sink = createExplainSink({
      opType: 'replaceOne',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: false,
      hasLimit: false,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();

    try {
      assertSupportedWriteOptions(options);
      validateDocumentFilter(filter);
      validateReplacement(replacement);
      const outcome = await serializeStoreWrite(this.collection.store, async () => {
        const result: ReplaceResult = {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        };
        const found = await this.collection.find(filter).next();
        if (!found) {
          if (!options?.upsert) {
            return {
              result,
              documentWrites: 0,
              indexNames: [],
              indexEntryUpdatesCount: 0,
              indexWriteDetails: [],
            };
          }

          const replacementDocument = buildReplacement<T>(
            replacement,
            replacementIdFromFilter(filter),
          );
          const indexNames = await insertDocument(
            this.collection.store,
            replacementDocument,
          );
          result.upsertedId = replacementDocument._id;
          result.upsertedCount = 1;
          return {
            result,
            documentWrites: 1,
            indexNames,
            indexEntryUpdatesCount: indexNames.length,
            indexWriteDetails: [],
          };
        }

        const replacementDocument = buildReplacement<T>(
          replacement,
          found._id,
        );
        const indexes = await this.collection.store.getIndexes();
        await this.modifyDocument({
          doc: found,
          filter,
          indexes,
          transform: () => replacementDocument,
          skipUnchanged: false,
        });
        result.matchedCount = 1;
        result.modifiedCount = 1;
        return {
          result,
          documentWrites: 1,
          indexNames: Array.from(indexes.keys()),
          indexEntryUpdatesCount: indexes.size * 2,
        };
      });

      sink.onWriteCost(
        outcome.documentWrites,
        0,
        outcome.indexEntryUpdatesCount,
        outcome.indexNames,
        0,
      );
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(outcome.result) ?? outcome.result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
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
  async findOneAndReplace(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options: FindOneAndReplaceOptions = {},
  ): Promise<WithId<T> | null | ExplainResult<WithId<T> | null>> {
    validateDocumentFilter(filter);
    validateReplacement(replacement);
    const sink = createExplainSink({
      opType: 'findOneAndReplace',
      namespace: this.collection.name,
      verbosity: options.explain,
      hasSort: !!options.sort,
      hasLimit: true,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();
    try {
      assertSupportedWriteOptions(options);
      const outcome = await serializeStoreWrite(this.collection.store, async () => {
        const found = await this.findOneForWrite(filter, options, sink, 'findOneAndReplace');
        if (!found) {
          if (!options.upsert) {
            return { result: null, documentWrites: 0, indexNames: [], indexEntryUpdatesCount: 0 };
          }
          const inserted = buildReplacement<T>(
            replacement,
            replacementIdFromFilter(filter),
          );
          const indexNames = await insertDocument(this.collection.store, inserted);
          return {
            result: options.returnDocument === 'after'
              ? this.returnSnapshot(inserted, filter, options)
              : null,
            documentWrites: 1,
            indexNames,
            indexEntryUpdatesCount: indexNames.length,
          };
        }

        const replaced = buildReplacement<T>(replacement, found._id);
        const indexes = await this.collection.store.getIndexes();
        await this.modifyDocument({
          doc: found,
          filter,
          indexes,
          transform: () => replaced,
          skipUnchanged: false,
        });
        return {
          result: this.returnSnapshot(
            options.returnDocument === 'after' ? replaced : found,
            filter,
            options,
          ),
          documentWrites: 1,
          indexNames: Array.from(indexes.keys()),
          indexEntryUpdatesCount: indexes.size * 2,
        };
      });
      sink.onWriteCost(
        outcome.documentWrites,
        0,
        outcome.indexEntryUpdatesCount,
        outcome.indexNames,
        0,
      );
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(outcome.result) ?? outcome.result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
  }

  deleteOne(
    filter: Record<string, any>,
    options: DeleteOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<DeleteResult>>;
  deleteOne(filter: Record<string, any>, options?: DeleteOptions): Promise<DeleteResult>;
  async deleteOne(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteResult | ExplainResult<DeleteResult>> {
    return this.deleteDocuments(filter, options, false);
  }

  deleteMany(
    filter: Record<string, any>,
    options: DeleteOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<DeleteManyResult>>;
  deleteMany(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteManyResult>;
  async deleteMany(
    filter: Record<string, any>,
    options?: DeleteOptions,
  ): Promise<DeleteManyResult | ExplainResult<DeleteManyResult>> {
    return this.deleteDocuments(filter, options, true);
  }

  findOneAndDelete(
    filter: Record<string, any>,
    options: FindOneAndDeleteOptions & { explain: ExplainVerbosity },
  ): Promise<ExplainResult<WithId<T> | null>>;
  findOneAndDelete(
    filter: Record<string, any>,
    options?: FindOneAndDeleteOptions,
  ): Promise<WithId<T> | null>;
  async findOneAndDelete(
    filter: Record<string, any>,
    options: FindOneAndDeleteOptions = {},
  ): Promise<WithId<T> | null | ExplainResult<WithId<T> | null>> {
    validateDocumentFilter(filter);
    const sink = createExplainSink({
      opType: 'findOneAndDelete',
      namespace: this.collection.name,
      verbosity: options.explain,
      hasSort: !!options.sort,
      hasLimit: true,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();
    try {
      const outcome = await serializeStoreWrite(this.collection.store, async () => {
        const found = await this.findOneForWrite(filter, options, sink, 'findOneAndDelete');
        if (!found) {
          return { result: null, documentWrites: 0, indexNames: [], indexEntryUpdatesCount: 0 };
        }
        const indexes = await this.collection.store.getIndexes();
        await this.collection.store.deleteOne(found);
        for (const index of indexes.values()) {
          await index.removeDocument(found);
        }
        return {
          result: this.returnSnapshot(found, filter, options),
          documentWrites: 1,
          indexNames: Array.from(indexes.keys()),
          indexEntryUpdatesCount: indexes.size,
        };
      });
      sink.onWriteCost(
        outcome.documentWrites,
        0,
        outcome.indexEntryUpdatesCount,
        outcome.indexNames,
        0,
      );
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(outcome.result) ?? outcome.result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
  }

  private async deleteDocuments(
    filter: Record<string, any>,
    options: DeleteOptions | undefined,
    many: true,
  ): Promise<DeleteManyResult | ExplainResult<DeleteManyResult>>;
  private async deleteDocuments(
    filter: Record<string, any>,
    options: DeleteOptions | undefined,
    many: false,
  ): Promise<DeleteResult | ExplainResult<DeleteResult>>;
  private async deleteDocuments(
    filter: Record<string, any>,
    options: DeleteOptions | undefined,
    many: boolean,
  ): Promise<DeleteResult | DeleteManyResult | ExplainResult<DeleteResult | DeleteManyResult>> {
    const sink = createExplainSink({
      opType: many ? 'deleteMany' : 'deleteOne',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: false,
      hasLimit: false,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();
    try {
      const logger = getLogger();
      validateDeleteFilter(filter);
      let outcome: {
        deletedCount: number;
        indexNames: string[];
        indexEntryUpdatesCount: number;
      };
      try {
        outcome = await serializeStoreWrite(this.collection.store, async () => {
          const documents = many
            ? await this.collection.find(filter).toArray()
            : await this.findOneForWrite(filter, options ?? {}, sink, 'deleteOne')
              .then(found => found ? [found] : []);
          if (documents.length === 0) {
            return {
              deletedCount: 0,
              indexNames: [],
              indexEntryUpdatesCount: 0,
            };
          }

          const indexes = await this.collection.store.getIndexes();
          const indexNames = new Set<string>();
          let indexEntryUpdatesCount = 0;
          for (const document of documents) {
            await this.collection.store.deleteOne(document);
            for (const [name, index] of indexes) {
              logger.debug('Removing doc in index', {
                name,
                id: String(document._id),
              });
              await index.removeDocument(document);
              indexNames.add(name);
              indexEntryUpdatesCount += 1;
            }
          }
          return {
            deletedCount: documents.length,
            indexNames: Array.from(indexNames),
            indexEntryUpdatesCount,
          };
        });
      } catch (error) {
        if (!many && error instanceof Error && error.name === 'NoSuchKey') {
          const result: DeleteResult = { acknowledged: true, deletedCount: 0 };
          sink.onWriteCost(0, 0, 0, [], 0);
          sink.onOpEnd(true, Date.now() - startMs);
          return sink.finalize(result) ?? result;
        }
        logger.error(
          error instanceof Error ? error : new Error(String(error)),
          'Error deleting document',
        );
        throw new MongoServerError(
          many ? 'Failed to delete documents' : 'Failed to delete document',
          {
            cause: error instanceof Error ? error : new Error(String(error)),
          },
        );
      }
      const result: DeleteResult | DeleteManyResult = {
        acknowledged: true,
        deletedCount: outcome.deletedCount,
      };
      sink.onWriteCost(
        outcome.deletedCount,
        0,
        outcome.indexEntryUpdatesCount,
        outcome.indexNames,
        0,
      );
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(result) ?? result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
  }

  private async updateDocuments(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: UpdateOptions | undefined,
    many: boolean,
  ): Promise<UpdateResult | ExplainResult<UpdateResult>> {
    const sink = createExplainSink({
      opType: many ? 'updateMany' : 'updateOne',
      namespace: this.collection.name,
      verbosity: options?.explain,
      hasSort: false,
      hasLimit: false,
      collectionName: this.collection.name,
    });
    const startMs = Date.now();

    try {
      assertSupportedWriteOptions(options);
      validateDocumentFilter(filter);
      validateUpdate(update, { arrayFilters: options?.arrayFilters });
      const operationTime = new Date();
      const outcome = await serializeStoreWrite(this.collection.store, async () => {
        const indexedCandidates = many
          ? await this.findIndexedPositionalCandidates(filter, update, options)
          : undefined;
        const docs = indexedCandidates
          ? await this.collection.store.findByIds(indexedCandidates.ids)
          : await this.collection.find(
            filter,
            many ? undefined : { limit: 1 },
          ).toArray();
        const result: UpdateResult = {
          acknowledged: true,
          matchedCount: indexedCandidates?.matchedCount ?? 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        };
        if (docs.length === 0 && result.matchedCount === 0) {
          if (!options?.upsert) {
            return {
              result,
              documentWrites: 0,
              indexNames: [],
              indexEntryUpdatesCount: 0,
            };
          }

          const upsertDocument = createUpsertDocument(filter, update, {
            operationTime,
            arrayFilters: options.arrayFilters,
          });
          const indexNames = await insertDocument(
            this.collection.store,
            upsertDocument as WithId<T>,
          );
          result.upsertedId = upsertDocument._id;
          result.upsertedCount = 1;
          return {
            result,
            documentWrites: 1,
            indexNames,
            indexEntryUpdatesCount: indexNames.length,
          };
        }

        const indexes = await this.collection.store.getIndexes();
        let indexEntryUpdatesCount = 0;
        const updatedIndexNames = new Set<string>();
        const indexUpdates: IndexUpdateResult[] = [];

        for (const doc of many ? docs : docs.slice(0, 1)) {
          const status = await this.updateDocument(
            doc,
            filter,
            update,
            indexes,
            operationTime,
            options?.arrayFilters,
          );
          if (status.status === 'stale') {
            if (indexedCandidates) result.matchedCount -= 1;
            continue;
          }
          if (!indexedCandidates) result.matchedCount += 1;
          if (status.status === 'unchanged') continue;
          result.modifiedCount += 1;
          for (const update of status.indexUpdates) {
            updatedIndexNames.add(update.indexName);
            indexEntryUpdatesCount += update.entryKeys.length;
            indexUpdates.push(update);
          }
        }

        return {
          result,
          documentWrites: result.modifiedCount,
          indexNames: Array.from(updatedIndexNames),
          indexEntryUpdatesCount,
          indexWriteDetails: explainIndexWriteDetails(
            this.collection.name,
            indexUpdates,
          ),
        };
      });

      sink.onWriteCost(
        outcome.documentWrites,
        0,
        outcome.indexEntryUpdatesCount,
        outcome.indexNames,
        0,
        outcome.indexWriteDetails,
      );
      sink.onOpEnd(true, Date.now() - startMs);
      return sink.finalize(outcome.result) ?? outcome.result;
    } catch (error) {
      sink.onOpEnd(false, Date.now() - startMs);
      throw error;
    }
  }

  private async findOneForWrite(
    filter: Record<string, any>,
    options: {
      sort?: FindOptions['sort'];
      projection?: FindOptions['projection'];
      explain?: ExplainVerbosity;
    },
    sink: Parameters<CollectionSearch<T>['findOneForWrite']>[2],
    operation:
      | 'findOneAndUpdate'
      | 'findOneAndReplace'
      | 'findOneAndDelete'
      | 'deleteOne',
  ): Promise<WithId<T> | null> {
    return this.search.findOneForWrite(
      filter,
      {
        sort: options.sort,
        explain: options.explain,
      },
      sink,
      operation,
    );
  }

  private async findIndexedPositionalCandidates(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: UpdateOptions | undefined,
  ): Promise<IndexedPositionalCandidates | undefined> {
    const queries = positionalArrayFilterQueries(
      update,
      options?.arrayFilters,
    );
    if (!queries) return undefined;
    const combinedQueries: Record<string, any>[] = [];
    for (const query of queries) {
      const combined = combineIndexedQueries(filter, query);
      if (!combined) return undefined;
      combinedQueries.push(combined);
    }
    const intersection = await this.collection.store.findIndexedIntersection(
      filter,
      combinedQueries,
    );
    if (!intersection) return undefined;

    return {
      matchedCount: intersection.matchedIds.size,
      ids: [...intersection.matchedIds].filter(id =>
        intersection.candidateIds.has(id)
      ),
    };
  }

  private returnSnapshot(
    document: WithId<T>,
    filter: Record<string, any>,
    options: {
      projection?: FindOptions['projection'];
    },
  ): WithId<T> {
    return options.projection
      ? projectDocument<WithId<T>, WithId<T>>(document, options.projection, filter)
      : document;
  }

  private async updateDocument(
    doc: WithId<T>,
    filter: Record<string, any>,
    update: Record<string, any>,
    indexes: Map<string, CollectionIndex>,
    operationTime: Date,
    arrayFilters: Record<string, any>[] | undefined,
    attempt = 0,
  ): Promise<DocumentModification> {
    return this.modifyDocument({
      doc,
      filter,
      indexes,
      transform: current => applyUpdate(current, update, {
        operationTime,
        filter,
        arrayFilters,
      }),
      skipUnchanged: true,
      attempt,
      reuseLoadedSnapshot: hasPositionalArrayUpdate(update),
    });
  }

  private async modifyDocument(options: {
    doc: WithId<T>;
    filter: Record<string, any>;
    indexes: Map<string, CollectionIndex>;
    transform: (current: WithId<T>) => WithId<T>;
    skipUnchanged: boolean;
    attempt?: number;
    reuseLoadedSnapshot?: boolean;
  }): Promise<DocumentModification> {
    const { doc, filter, indexes, transform, skipUnchanged } = options;
    const attempt = options.attempt ?? 0;
    const updatedDoc = transform(doc);
    if (skipUnchanged && isDeepStrictEqual(doc, updatedDoc)) {
      return { status: 'unchanged', indexUpdates: [] };
    }

    const claimed: CollectionIndex[] = [];
    try {
      for (const index of indexes.values()) {
        if (index.unique && !index.hasSameUniqueKey(doc, updatedDoc)) {
          await index.addDocument(updatedDoc);
          claimed.push(index);
        }
      }

      await this.collection.store.updateOne(
        doc._id,
        current => {
          if (!isDeepStrictEqual(current, doc)) {
            throw new StaleUpdateSnapshotError();
          }
          return transform(current);
        },
        current => matchesDocument(current, filter),
        options.reuseLoadedSnapshot ? doc : undefined,
      );
    } catch (error) {
      const filterChanged =
        error instanceof Error &&
        error.message.includes('does not match filter after reload');
      const snapshotChanged = error instanceof StaleUpdateSnapshotError;
      const current = filterChanged || snapshotChanged
        ? await this.collection.findOne({ _id: doc._id })
        : doc;
      const cleanupErrors = await rollbackUniqueIndexes(claimed, current, updatedDoc);
      if (cleanupErrors.length > 0) {
        throw new MongoServerError(
          `Update failed and ${cleanupErrors.length} unique index claim(s) could not be rolled back`,
          {
            cause: error instanceof Error ? error : new Error(String(error)),
          },
        );
      }
      if (filterChanged) return { status: 'stale', indexUpdates: [] };
      if (snapshotChanged) {
        if (attempt >= 2) {
          throw new PreconditionFailedError('Document changed repeatedly during update');
        }
        if (!current || !matchesDocument(current, filter)) {
          return { status: 'stale', indexUpdates: [] };
        }
        return this.modifyDocument({
          ...options,
          doc: current,
          attempt: attempt + 1,
        });
      }
      throw error;
    }

    const indexUpdates: IndexUpdateResult[] = [];
    for (const [name, index] of indexes) {
      getLogger().debug('Updating doc in index', {
        name,
        id: String(updatedDoc._id),
      });
      indexUpdates.push(
        await index.updateIndexOnDocumentUpdate(doc, updatedDoc),
      );
    }
    return { status: 'modified', indexUpdates };
  }
}

function explainIndexWriteDetails(
  collectionName: string,
  updates: IndexUpdateResult[],
): Array<{ indexName: string; filePath: string; updatedEntries: number }> {
  const details = new Map<string, {
    indexName: string;
    filePath: string;
    updatedEntries: number;
  }>();
  for (const update of updates) {
    for (const entryKey of update.entryKeys) {
      const encodedKey = entryKey
        .split('|')
        .map(value => encodeURIComponent(value))
        .join('|');
      const filePath =
        `${collectionName}/indices/${update.indexName}/${encodedKey}.json`;
      const existing = details.get(filePath);
      if (existing) {
        existing.updatedEntries += 1;
      } else {
        details.set(filePath, {
          indexName: update.indexName,
          filePath,
          updatedEntries: 1,
        });
      }
    }
  }
  return Array.from(details.values()).sort((left, right) =>
    left.filePath.localeCompare(right.filePath)
  );
}

function combineIndexedQueries(
  left: Record<string, any>,
  right: Record<string, any>,
): Record<string, any> | undefined {
  const combined = { ...left };
  for (const [field, value] of Object.entries(right)) {
    if (
      Object.prototype.hasOwnProperty.call(combined, field) &&
      JSON.stringify(combined[field]) !== JSON.stringify(value)
    ) {
      return undefined;
    }
    combined[field] = value;
  }
  return combined;
}

function validateDocumentFilter(filter: Record<string, any>): void {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) {
    throw new MongoInvalidArgumentError('filter must be a document');
  }
  assertSupportedQueryOperators(filter);
}

function assertSupportedWriteOptions(options?: {
  bypassDocumentValidation?: boolean;
  explain?: ExplainVerbosity;
}): void {
  if (
    options !== undefined &&
    Object.prototype.hasOwnProperty.call(options, 'bypassDocumentValidation') &&
    !options.explain
  ) {
    throw new MongoNotImplementedError(
      'bypassDocumentValidation is not implemented in Sengo',
    );
  }
}

function validateOperatorUpdate(
  update: Record<string, any>,
  options: { arrayFilters?: Record<string, any>[] },
): void {
  if (
    update === null ||
    typeof update !== 'object' ||
    Array.isArray(update) ||
    Object.keys(update).length === 0 ||
    Object.keys(update).some(key => !key.startsWith('$'))
  ) {
    throw new MongoInvalidArgumentError(
      'update must be a document containing update operators',
    );
  }
  validateUpdate(update, { arrayFilters: options.arrayFilters });
}
