import {
  DuplicateKeyError,
  MongoBulkWriteError,
  MongoInvalidArgumentError,
  type MongoBulkWriteErrorEntry,
} from '../../errors';
import type { OptionalUnlessRequiredId } from '../../types';
import { buildReplacement, replacementIdFromFilter } from './replace';
import type {
  BulkWriteOperation,
  BulkWriteResult,
  DeleteManyResult,
  DeleteResult,
  InsertOneResult,
  ReplaceResult,
  UpdateResult,
} from './types';
import { createUpsertDocument } from './update';

type BulkWriteCollection<T> = {
  insertOne(document: OptionalUnlessRequiredId<T>): Promise<InsertOneResult<T>>;
  updateOne(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: { upsert?: boolean; arrayFilters?: Record<string, any>[] },
  ): Promise<UpdateResult>;
  updateMany(
    filter: Record<string, any>,
    update: Record<string, any>,
    options?: { upsert?: boolean; arrayFilters?: Record<string, any>[] },
  ): Promise<UpdateResult>;
  replaceOne(
    filter: Record<string, any>,
    replacement: Record<string, any>,
    options?: { upsert?: boolean },
  ): Promise<ReplaceResult>;
  deleteOne(filter: Record<string, any>): Promise<DeleteResult>;
  deleteMany(filter: Record<string, any>): Promise<DeleteManyResult>;
};

type OperationPayloads<T> = {
  [K in BulkWriteOperation<T> as keyof K]: K[keyof K];
};

type Handler<T, P> = (
  payload: P,
  context: BulkWriteContext<T>,
) => Promise<void>;

type BulkWriteHandlers<T> = {
  [K in keyof OperationPayloads<T>]: Handler<T, OperationPayloads<T>[K]>;
};

type BulkWriteContext<T> = {
  collection: BulkWriteCollection<T>;
  operationIndex: number;
  result: BulkWriteResult;
};

export class BulkWriteExecutor<T> {
  private readonly handlers: BulkWriteHandlers<T> = {
    insertOne: async ({ document }, context) => {
      const outcome = await context.collection.insertOne(
        document as OptionalUnlessRequiredId<T>,
      );
      context.result.insertedCount += 1;
      context.result.insertedIds[context.operationIndex] = outcome.insertedId;
    },
    updateOne: async ({ filter, update, upsert, arrayFilters }, context) => {
      if (
        upsert
        && replacementIdFromFilter(filter) !== undefined
        && await this.tryInsertUpsert(
          createUpsertDocument(filter, update, { arrayFilters }),
          context,
        )
      ) return;
      this.aggregateUpdate(
        await context.collection.updateOne(filter, update, { upsert, arrayFilters }),
        context,
      );
    },
    updateMany: async ({ filter, update, upsert, arrayFilters }, context) => {
      this.aggregateUpdate(
        await context.collection.updateMany(filter, update, { upsert, arrayFilters }),
        context,
      );
    },
    replaceOne: async ({ filter, replacement, upsert }, context) => {
      const replacementId = replacementIdFromFilter(filter);
      if (
        upsert
        && replacementId !== undefined
        && await this.tryInsertUpsert(
          buildReplacement<T>(replacement, replacementId),
          context,
        )
      ) return;
      this.aggregateUpdate(
        await context.collection.replaceOne(filter, replacement, { upsert }),
        context,
      );
    },
    deleteOne: async ({ filter }, context) => {
      context.result.deletedCount += (
        await context.collection.deleteOne(filter)
      ).deletedCount;
    },
    deleteMany: async ({ filter }, context) => {
      context.result.deletedCount += (
        await context.collection.deleteMany(filter)
      ).deletedCount;
    },
  };

  constructor(private readonly collection: BulkWriteCollection<T>) {}

  async execute(
    operations: BulkWriteOperation<T>[],
    ordered: boolean,
  ): Promise<BulkWriteResult> {
    if (!Array.isArray(operations) || operations.length === 0) {
      throw new MongoInvalidArgumentError('operations must be a non-empty array');
    }

    const result = this.createResult();
    const writeErrors: MongoBulkWriteErrorEntry[] = [];
    for (const [operationIndex, operation] of operations.entries()) {
      try {
        const name = this.operationName(operation);
        await this.executeHandler(name, operation, {
          collection: this.collection,
          operationIndex,
          result,
        });
      } catch (error) {
        writeErrors.push(this.writeError(operationIndex, error));
        if (ordered) break;
      }
    }

    if (writeErrors.length > 0) {
      throw new MongoBulkWriteError(
        `${writeErrors.length} write operation(s) failed`,
        { cause: writeErrors[0].error },
        { writeErrors, result },
      );
    }
    return result;
  }

  private executeHandler<K extends keyof BulkWriteHandlers<T>>(
    name: K,
    operation: BulkWriteOperation<T>,
    context: BulkWriteContext<T>,
  ): Promise<void> {
    const payload = (operation as Record<K, OperationPayloads<T>[K]>)[name];
    return this.handlers[name](payload, context);
  }

  private createResult(): BulkWriteResult {
    return {
      acknowledged: true,
      insertedCount: 0,
      insertedIds: {},
      matchedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      upsertedCount: 0,
      upsertedIds: {},
    };
  }

  private operationName(operation: BulkWriteOperation<T>): keyof BulkWriteHandlers<T> {
    if (operation === null || typeof operation !== 'object' || Array.isArray(operation)) {
      throw new MongoInvalidArgumentError('Each operation must be a document');
    }
    const names = Object.keys(operation) as Array<keyof BulkWriteHandlers<T>>;
    if (
      names.length !== 1
      || !Object.prototype.hasOwnProperty.call(this.handlers, names[0])
    ) {
      throw new MongoInvalidArgumentError(
        'Each operation must contain exactly one supported operation',
      );
    }
    return names[0];
  }

  private aggregateUpdate(outcome: UpdateResult, context: BulkWriteContext<T>): void {
    context.result.matchedCount += outcome.matchedCount;
    context.result.modifiedCount += outcome.modifiedCount;
    context.result.upsertedCount += outcome.upsertedCount;
    if (outcome.upsertedCount > 0) {
      context.result.upsertedIds[context.operationIndex] = outcome.upsertedId;
    }
  }

  private async tryInsertUpsert(
    document: Record<string, any>,
    context: BulkWriteContext<T>,
  ): Promise<boolean> {
    try {
      const outcome = await context.collection.insertOne(
        document as OptionalUnlessRequiredId<T>,
      );
      context.result.upsertedCount += 1;
      context.result.upsertedIds[context.operationIndex] = outcome.insertedId;
      return true;
    } catch (error) {
      if (error instanceof DuplicateKeyError) return false;
      throw error;
    }
  }

  private writeError(index: number, error: unknown): MongoBulkWriteErrorEntry {
    const cause = error instanceof Error ? error : new Error(String(error));
    return {
      index,
      ...('code' in cause ? { code: cause.code as string | number | undefined } : {}),
      errmsg: cause.message,
      error: cause,
    };
  }
}
