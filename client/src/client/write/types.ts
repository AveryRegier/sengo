import type { InferIdType, OptionalUnlessRequiredId } from '../../types';
import type { Sort } from '../../util/sort.js';
import type { ProjectionSpec } from '../../util/projection';
import type { ExplainVerbosity } from '../explain';

export type UpdateOptions = {
  upsert?: boolean;
  bypassDocumentValidation?: boolean;
  explain?: ExplainVerbosity;
  arrayFilters?: Record<string, any>[];
};

export type UpdateResult = {
  acknowledged: true;
  matchedCount: number;
  modifiedCount: number;
  upsertedCount: number;
  upsertedId: unknown | null;
};

export type ReplaceOptions = UpdateOptions;
export type ReplaceResult = UpdateResult;

export type InsertManyOptions = {
  ordered?: boolean;
  bypassDocumentValidation?: boolean;
  explain?: ExplainVerbosity;
};

export type InsertOneOptions = {
  bypassDocumentValidation?: boolean;
  explain?: ExplainVerbosity;
};

export type InsertOneResult<T = Record<string, any>> = {
  acknowledged: true;
  insertedId: InferIdType<T>;
};

export type InsertManyResult = {
  acknowledged: true;
  insertedCount: number;
  insertedIds: Record<number, unknown>;
};

export type DeleteOptions = {
  explain?: ExplainVerbosity;
};

export type DeleteResult = {
  acknowledged: true;
  deletedCount: number;
};

export type DeleteManyResult = DeleteResult;

export type FindOneAndUpdateOptions = {
  sort?: Sort;
  projection?: ProjectionSpec;
  returnDocument?: 'before' | 'after';
  upsert?: boolean;
  explain?: ExplainVerbosity;
  arrayFilters?: Record<string, any>[];
};

export type FindOneAndReplaceOptions = FindOneAndUpdateOptions;

export type FindOneAndDeleteOptions = {
  sort?: Sort;
  projection?: ProjectionSpec;
  explain?: ExplainVerbosity;
};

export type BulkWriteOperation<T = Record<string, any>> =
  | { insertOne: { document: OptionalUnlessRequiredId<T> } }
  | { updateOne: { filter: Record<string, any>; update: Record<string, any>; upsert?: boolean; arrayFilters?: Record<string, any>[] } }
  | { updateMany: { filter: Record<string, any>; update: Record<string, any>; upsert?: boolean; arrayFilters?: Record<string, any>[] } }
  | { replaceOne: { filter: Record<string, any>; replacement: Record<string, any>; upsert?: boolean } }
  | { deleteOne: { filter: Record<string, any> } }
  | { deleteMany: { filter: Record<string, any> } };

export type BulkWriteOptions = {
  ordered?: boolean;
  bypassDocumentValidation?: boolean;
};

export type BulkWriteResult = {
  acknowledged: true;
  insertedCount: number;
  insertedIds: Record<number, unknown>;
  matchedCount: number;
  modifiedCount: number;
  deletedCount: number;
  upsertedCount: number;
  upsertedIds: Record<number, unknown>;
};
