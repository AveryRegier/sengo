import type { ObjectId } from "bson";
import type { Readable } from "node:stream";
import { SortDirection } from "./util/sort";
import type { ProjectionSpec } from "./util/projection";
import type { ExplainResult, ExplainVerbosity } from "./client/explain";
import type { Hint } from "./client/search/types";

type EnhancedOmit<T, K extends PropertyKey> =
  string extends keyof T
    ? T
    : T extends unknown
      ? Pick<T, Exclude<keyof T, K>>
      : never;

export type Order = SortDirection | 'text';
export type IndexKeyRecord = Record<string, Order>;
export type IndexDefinition = string | IndexKeyRecord;
export type CreateIndexOptions = {
  unique?: boolean;
  idOrderingUnsafe?: boolean;
  finalFieldUnsafe?: boolean;
};
export type InferIdType<T> =
  T extends { _id: infer Id }
    ? Record<any, never> extends Id
      ? never
      : Id
    : T extends { _id?: infer Id }
      ? unknown extends Id
        ? ObjectId
        : Id
      : ObjectId;
export type WithId<T> = EnhancedOmit<T, '_id'> & { _id: InferIdType<T> };
export type OptionalUnlessRequiredId<T> = T extends { _id: any }
  ? T
  : EnhancedOmit<T, '_id'> & { _id?: InferIdType<T> };
export type Filter<T> = Partial<Record<keyof T, any>>; // not right yet
export type CursorFlag =
  | 'tailable'
  | 'oplogReplay'
  | 'noCursorTimeout'
  | 'awaitData'
  | 'exhaust'
  | 'partial';
export type Cursor<T> = {
  next(): Promise<T | null>;
  toArray(): Promise<T[]>;
  close(): Promise<void>;
  hasNext(): Promise<boolean>;
  tryNext(): Promise<T | null>;
  forEach(callback: (doc: T) => boolean | void): Promise<void>;
  isClosed(): Promise<boolean>;
  isExhausted(): Promise<boolean>;
  map<U>(transform: (doc: T) => U): FindCursor<U>;
  project<U = T>(spec: ProjectionSpec): FindCursor<U>;
  count(): Promise<number>;
  batchSize(amount: number): FindCursor<T>;
  sort(spec: unknown): FindCursor<T>;
  skip(amount: number): FindCursor<T>;
  limit(amount: number): FindCursor<T>;
  hint(hint: Hint): FindCursor<T>;
  maxTimeMS(value: number): FindCursor<T>;
  addCursorFlag(flag: CursorFlag, value: boolean): FindCursor<T>;
  clone(): FindCursor<T>;
  rewind(): void;
  stream(): Readable & AsyncIterable<T>;
  bufferedCount(): number;
  explain(verbosity?: ExplainVerbosity): Promise<ExplainResult<T[]>>;
  [Symbol.asyncIterator](): AsyncGenerator<T, void, unknown>;
}

export type FindCursor<T> = Cursor<T>;
