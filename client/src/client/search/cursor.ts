import { Readable } from 'node:stream';
import { MongoInvalidArgumentError, MongoServerError } from '../../errors.js';
import type { FindOptions, Hint } from './types';
import type { CursorFlag, FindCursor } from '../../types';
import type { Sort } from '../../util/sort.js';
import { projectDocument, type ProjectionSpec } from '../../util/projection';
import type { ExplainResult, ExplainVerbosity } from '../explain';
import type { CancellableAsyncIterable } from '../../util/cancellableIterator';

type Loader<T> = (options: FindOptions) => Promise<T[]>;
type IteratorLoader<T> = (
  options: FindOptions,
) => Promise<CancellableAsyncIterable<T>>;
type CountLoader = (options: FindOptions) => Promise<number>;
type ExplainLoader<T> = (
  options: FindOptions,
  verbosity: ExplainVerbosity,
) => Promise<ExplainResult<T[]>>;

const CURSOR_FLAGS = new Set<CursorFlag>([
  'tailable',
  'oplogReplay',
  'noCursorTimeout',
  'awaitData',
  'exhaust',
  'partial',
]);

const EXPLAIN_VERBOSITIES = new Set<ExplainVerbosity>([
  'queryPlanner',
  'executionStats',
  'allPlansExecution',
]);

function normalizeSortSpec(spec: unknown): Sort {
  let entries: [string, unknown][];

  if (typeof spec === 'string') {
    entries = [[spec, 1]];
  } else if (Array.isArray(spec)) {
    entries = spec.map((entry) => {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') {
        throw new MongoInvalidArgumentError('Invalid sort specification');
      }
      return [entry[0], entry[1]];
    });
  } else if (spec !== null && typeof spec === 'object') {
    entries = Object.entries(spec);
  } else {
    throw new MongoInvalidArgumentError('Invalid sort specification');
  }

  const normalized: Sort = {};
  for (const [field, direction] of entries) {
    if (direction !== 1 && direction !== -1) {
      throw new MongoInvalidArgumentError(`Invalid sort direction for field "${field}"`);
    }
    normalized[field] = direction;
  }
  return normalized;
}

function normalizeWindowAmount(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new MongoInvalidArgumentError(`${label} requires an integer value`);
  }
  if (value < 0) {
    throw new MongoInvalidArgumentError(`${label} must be >= 0`);
  }
  return Math.floor(value);
}

function normalizeMaxTimeMS(value: number): number {
  if (typeof value !== 'number') {
    throw new MongoInvalidArgumentError('maxTimeMS requires a number');
  }
  if (!Number.isInteger(value) || value < 0 || value > 2_147_483_647) {
    const error = new MongoServerError('maxTimeMS requires an integer between 0 and 2147483647');
    error.code = 2;
    throw error;
  }
  return value;
}

function normalizeExplainVerbosity(value: ExplainVerbosity): ExplainVerbosity {
  if (!EXPLAIN_VERBOSITIES.has(value)) {
    const error = new MongoServerError(`Invalid explain verbosity: ${String(value)}`);
    error.code = 2;
    throw error;
  }
  return value;
}

export class LoadCursor<T> implements FindCursor<T> {
  private _docs: T[] | undefined;
  private _index = 0;
  private _closed = false;
  private _initialized = false;
  private _loadPromise: Promise<T[]> | undefined;
  private _source?: CancellableAsyncIterable<T>;
  private _sourceIterator?: AsyncIterator<T>;
  private _sourcePromise?: Promise<CancellableAsyncIterable<T>>;
  private _peek?: IteratorResult<T>;
  private _configurationError: Error | undefined;
  private _options: FindOptions;

  constructor(
    private readonly _loader: Loader<T>,
    options: FindOptions = {},
    private readonly _countLoader?: CountLoader,
    private readonly _explainLoader?: ExplainLoader<T>,
    private readonly _iteratorLoader?: IteratorLoader<T>,
  ) {
    this._options = {
      ...options,
      cursorFlags: options.cursorFlags ? { ...options.cursorFlags } : undefined,
    };
  }

  private rejectOrInitialize(): void {
    this._initialized = true;
    if (this._configurationError) {
      throw this._configurationError;
    }
  }

  private async ensureLoaded(): Promise<T[]> {
    this.rejectOrInitialize();
    if (!this._loadPromise) {
      this._loadPromise = this._loader(this._options);
    }
    if (!this._docs) {
      const currentDocs = await this._loadPromise;
      this._docs ??= currentDocs;
    }
    return this._docs;
  }

  private async ensureIterator(): Promise<AsyncIterator<T>> {
    this.rejectOrInitialize();
    if (!this._sourceIterator) {
      this._sourcePromise ??= this._iteratorLoader!(this._options);
      this._source = await this._sourcePromise;
      this._sourceIterator = this._source[Symbol.asyncIterator]();
    }
    return this._sourceIterator;
  }

  private canIterate(): boolean {
    return !!this._iteratorLoader;
  }

  private setConfigurationError(error: unknown): void {
    this._configurationError = error instanceof Error
      ? error
      : new MongoInvalidArgumentError(String(error));
  }

  public async next(): Promise<T | null> {
    if (this._closed) return null;
    if (this.canIterate()) return this.nextFromIterator();
    const docs = await this.ensureLoaded();
    if (this._closed) return null;
    if (this._index < docs.length) {
      const result = docs[this._index++];
      if (this._index === docs.length) this._closed = true;
      return result;
    }
    this._closed = true;
    return null;
  }

  private async nextFromIterator(): Promise<T | null> {
    const current = this._peek ?? await (await this.ensureIterator()).next();
    this._peek = undefined;
    if (current.done) {
      await this.close();
      return null;
    }
    return current.value;
  }

  public async toArray(): Promise<T[]> {
    if (this._closed) return [];
    if (this.canIterate()) {
      const remaining: T[] = [];
      let started = false;
      try {
        const source = await this._sourceForIteration();
        started = true;
        for await (const document of source) {
          remaining.push(document);
        }
      } finally {
        if (started) await this.close();
      }
      return remaining;
    }
    const docs = await this.ensureLoaded();
    const remaining = docs.slice(this._index);
    this._index = docs.length;
    this._closed = true;
    return remaining;
  }

  public async close(): Promise<void> {
    if (!this._closed) await this._source?.cancel();
    this._closed = true;
    this._source = undefined;
    this._sourceIterator = undefined;
    this._sourcePromise = undefined;
    this._peek = undefined;
  }

  public async hasNext(): Promise<boolean> {
    if (this._closed) return false;
    if (this.canIterate()) {
      if (!this._peek) this._peek = await (await this.ensureIterator()).next();
      if (!this._peek.done) return true;
      await this.close();
      return false;
    }
    const docs = await this.ensureLoaded();
    const result = this._index < docs.length;
    if (!result) this._closed = true;
    return result;
  }

  public async tryNext(): Promise<T | null> {
    return this.next();
  }

  public async forEach(callback: (doc: T) => boolean | void): Promise<void> {
    try {
      let doc: T | null;
      while ((doc = await this.next()) !== null) {
        if (callback(doc) === false) return;
      }
    } finally {
      if (this.canIterate()) await this.close();
    }
  }

  public async isClosed(): Promise<boolean> {
    return this._closed;
  }

  public async isExhausted(): Promise<boolean> {
    return this._closed;
  }

  public map<U>(transform: (doc: T) => U): FindCursor<U> {
    return new MappedCursor(this, transform);
  }

  public project<U = T>(spec: ProjectionSpec): FindCursor<U> {
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
    } else {
      this._configurationError = undefined;
      this._options.projection = spec;
    }
    return this as unknown as FindCursor<U>;
  }

  public batchSize(amount: number): this {
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
    } else {
      this._options.batchSize = amount;
    }
    return this;
  }

  public async count(): Promise<number> {
    if (this._configurationError) {
      throw this._configurationError;
    }
    const countOptions = { ...this._options, sort: undefined };
    if (this._countLoader) {
      return this._countLoader(countOptions);
    }
    const docs = await this._loader(countOptions);
    return docs.length;
  }

  public sort(spec: unknown): this {
    let normalized: Sort;
    try {
      normalized = normalizeSortSpec(spec);
    } catch (error) {
      this.setConfigurationError(error);
      return this;
    }
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
      return this;
    }
    this._configurationError = undefined;
    this._options.sort = normalized;
    return this;
  }

  public skip(amount: number): this {
    let normalized: number;
    try {
      normalized = normalizeWindowAmount(amount, 'Skip');
    } catch (error) {
      this.setConfigurationError(error);
      return this;
    }
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
      return this;
    }
    this._configurationError = undefined;
    this._options.skip = normalized;
    return this;
  }

  public limit(amount: number): this {
    let normalized: number;
    try {
      normalized = normalizeWindowAmount(amount, 'Limit');
    } catch (error) {
      this.setConfigurationError(error);
      return this;
    }
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
      return this;
    }
    this._configurationError = undefined;
    this._options.limit = normalized;
    return this;
  }

  public hint(hint: Hint): this {
    if (this._initialized) {
      throw new MongoInvalidArgumentError('Cursor is already initialized');
    }
    this._options.hint = hint;
    return this;
  }

  public maxTimeMS(value: number): this {
    let normalized: number;
    try {
      normalized = normalizeMaxTimeMS(value);
    } catch (error) {
      this.setConfigurationError(error);
      return this;
    }
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
      return this;
    }
    this._configurationError = undefined;
    this._options.maxTimeMS = normalized;
    return this;
  }

  public addCursorFlag(flag: CursorFlag, value: boolean): this {
    if (!CURSOR_FLAGS.has(flag)) {
      this.setConfigurationError(new MongoInvalidArgumentError(`Unsupported cursor flag: ${String(flag)}`));
      return this;
    }
    if (this._initialized) {
      this.setConfigurationError(new MongoInvalidArgumentError('Cursor is already initialized'));
      return this;
    }
    this._configurationError = undefined;
    const cursorFlags = { ...this._options.cursorFlags };
    if (value) {
      cursorFlags[flag] = true;
    } else {
      delete cursorFlags[flag];
    }
    this._options.cursorFlags = cursorFlags;
    return this;
  }

  public clone(): FindCursor<T> {
    return new LoadCursor(
      this._loader,
      this._options,
      this._countLoader,
      this._explainLoader,
      this._iteratorLoader,
    );
  }

  public rewind(): void {
    this._docs = undefined;
    this._index = 0;
    this._closed = false;
    this._initialized = false;
    this._loadPromise = undefined;
    this._source = undefined;
    this._sourceIterator = undefined;
    this._sourcePromise = undefined;
    this._peek = undefined;
  }

  public stream(): Readable & AsyncIterable<T> {
    return Readable.from(this[Symbol.asyncIterator](), { objectMode: true });
  }

  public bufferedCount(): number {
    if (this.canIterate()) {
      const sourceCount = this._source?.bufferedCount?.() ?? 0;
      return sourceCount + (this._peek?.done === false ? 1 : 0);
    }
    return this._docs ? this._docs.length - this._index : 0;
  }

  public async explain(
    verbosity: ExplainVerbosity = 'executionStats',
  ): Promise<ExplainResult<T[]>> {
    const normalized = normalizeExplainVerbosity(verbosity);
    if (!this._explainLoader) {
      throw new MongoInvalidArgumentError('Explain is unavailable for this cursor');
    }
    if (this._configurationError) {
      throw this._configurationError;
    }
    return this._explainLoader({ ...this._options }, normalized);
  }

  public async *[Symbol.asyncIterator](): AsyncGenerator<T, void, unknown> {
    let doc: T | null;
    while ((doc = await this.next()) !== null) {
      yield doc;
    }
  }

  private async _sourceForIteration(): Promise<AsyncIterable<T>> {
    this.rejectOrInitialize();
    if (!this._sourcePromise) {
      this._sourcePromise = this._iteratorLoader!(this._options);
    }
    const source = this._source ?? await this._sourcePromise;
    if (!this._source) {
      this._source = source;
      this._sourcePromise = Promise.resolve(source);
    }
    if (this._peek && !this._peek.done) {
      const peek = this._peek;
      this._peek = undefined;
      return {
        async *[Symbol.asyncIterator]() {
          yield peek.value;
          for await (const value of source) yield value;
        },
      };
    }
    return source;
  }
}

class MappedCursor<T, U> implements FindCursor<U> {
  constructor(
    private readonly _source: FindCursor<T>,
    private readonly _transform: (doc: T) => U,
  ) {}

  async next(): Promise<U | null> {
    const doc = await this._source.next();
    return doc === null ? null : this._transform(doc);
  }

  async toArray(): Promise<U[]> {
    return (await this._source.toArray()).map(this._transform);
  }

  async close(): Promise<void> {
    await this._source.close();
  }

  async hasNext(): Promise<boolean> {
    return this._source.hasNext();
  }

  async tryNext(): Promise<U | null> {
    return this.next();
  }

  async forEach(callback: (doc: U) => boolean | void): Promise<void> {
    await this._source.forEach(doc => callback(this._transform(doc)));
  }

  async isClosed(): Promise<boolean> {
    return this._source.isClosed();
  }

  async isExhausted(): Promise<boolean> {
    return this._source.isExhausted();
  }

  map<V>(transform: (doc: U) => V): FindCursor<V> {
    return new MappedCursor(this, transform);
  }

  project<V = U>(spec: ProjectionSpec): FindCursor<V> {
    return new MappedCursor<U, V>(this, doc => projectDocument<U, V>(doc, spec));
  }

  batchSize(amount: number): this {
    this._source.batchSize(amount);
    return this;
  }

  count(): Promise<number> {
    return this._source.count();
  }

  sort(spec: unknown): this {
    this._source.sort(spec);
    return this;
  }

  skip(amount: number): this {
    this._source.skip(amount);
    return this;
  }

  limit(amount: number): this {
    this._source.limit(amount);
    return this;
  }

  hint(hint: Hint): this {
    this._source.hint(hint);
    return this;
  }

  maxTimeMS(value: number): this {
    this._source.maxTimeMS(value);
    return this;
  }

  addCursorFlag(flag: CursorFlag, value: boolean): this {
    this._source.addCursorFlag(flag, value);
    return this;
  }

  clone(): FindCursor<U> {
    return new MappedCursor(this._source.clone(), this._transform);
  }

  rewind(): void {
    this._source.rewind();
  }

  stream(): Readable & AsyncIterable<U> {
    return Readable.from(this[Symbol.asyncIterator](), { objectMode: true });
  }

  bufferedCount(): number {
    return this._source.bufferedCount();
  }

  async explain(verbosity: ExplainVerbosity = 'executionStats'): Promise<ExplainResult<U[]>> {
    const explanation = await this._source.explain(verbosity);
    return {
      ...explanation,
      result: explanation.result?.map(this._transform),
    };
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<U, void, unknown> {
    let doc: U | null;
    while ((doc = await this.next()) !== null) {
      yield doc;
    }
  }
}
