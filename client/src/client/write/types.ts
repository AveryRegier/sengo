import type { InferIdType } from '../../types';
import type { ExplainVerbosity } from '../explain';

export type UpdateOptions = {
  upsert?: boolean;
  explain?: ExplainVerbosity;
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
  deletedCount: number;
};

export type DeleteManyResult = DeleteResult & {
  acknowledged: true;
};
