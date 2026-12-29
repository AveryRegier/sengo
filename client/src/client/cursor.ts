import { MongoInvalidArgumentError } from '../errors.js';
import type { FindOptions } from './collection';
import type { FindCursor } from '../types';
import type { Sort } from '../util/sort.js';

type Loader<T> = (options: FindOptions) => Promise<T[]>;
type CountLoader = (options: FindOptions) => Promise<number>;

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

function projectDocument<T, U>(doc: T, spec: Record<string, 0 | 1>): U {
  const source = doc as Record<string, unknown>;
  const includes = Object.values(spec).some(value => value === 1);
  const result: Record<string, unknown> = {};

  if (includes) {
    for (const [field, value] of Object.entries(spec)) {
      if (value === 1 && Object.prototype.hasOwnProperty.call(source, field)) {
        result[field] = source[field];
      }
    }
    if (spec._id !== 0 && Object.prototype.hasOwnProperty.call(source, '_id')) {
      result._id = source._id;
    }
  } else {
    Object.assign(result, source);
    for (const [field, value] of Object.entries(spec)) {
      if (value === 0) delete result[field];
    }
  }

  return result as U;
}

export class LoadCursor<T> implements FindCursor<T> {
  private _docs: T[] | undefined;
  private _index = 0;
  private _closed = false;
  private _initialized = false;
  private _loadPromise: Promise<T[]> | undefined;
  private _configurationError: Error | undefined;
  private _options: FindOptions;

  constructor(
    private readonly _loader: Loader<T>,
    options: FindOptions = {},
    private readonly _countLoader?: CountLoader,
  ) {
    this._options = { ...options };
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

  private setConfigurationError(error: unknown): void {
    this._configurationError = error instanceof Error
      ? error
      : new MongoInvalidArgumentError(String(error));
  }

  public async next(): Promise<T | null> {
    if (this._closed) return null;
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

  public async toArray(): Promise<T[]> {
    if (this._closed) return [];
    const docs = await this.ensureLoaded();
    const remaining = docs.slice(this._index);
    this._index = docs.length;
    this._closed = true;
    return remaining;
  }

  public async close(): Promise<void> {
    this._closed = true;
  }

  public async hasNext(): Promise<boolean> {
    if (this._closed) return false;
    const docs = await this.ensureLoaded();
    const result = this._index < docs.length;
    if (!result) this._closed = true;
    return result;
  }

  public async tryNext(): Promise<T | null> {
    return this.next();
  }

  public async forEach(callback: (doc: T) => boolean | void): Promise<void> {
    let doc: T | null;
    while ((doc = await this.next()) !== null) {
      if (callback(doc) === false) return;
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

  public project<U = T>(spec: Record<string, 0 | 1>): FindCursor<U> {
    return new MappedCursor<T, U>(this, doc => projectDocument<T, U>(doc, spec));
  }

  public batchSize(_amount: number): this {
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

  public async *[Symbol.asyncIterator](): AsyncGenerator<T, void, unknown> {
    let doc: T | null;
    while ((doc = await this.next()) !== null) {
      yield doc;
    }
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

  project<V = U>(spec: Record<string, 0 | 1>): FindCursor<V> {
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

  async *[Symbol.asyncIterator](): AsyncGenerator<U, void, unknown> {
    let doc: U | null;
    while ((doc = await this.next()) !== null) {
      yield doc;
    }
  }
}
