import { S3CollectionStore } from '../../../src/repository/s3/s3CollectionStore';
import type { S3CollectionStoreOptions } from '../../../src/repository/s3/s3CollectionStore';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { S3BucketSimulator } from './S3BucketSimulator';
import { toCancellableIterable } from '../../../src/util/cancellableIterator';
import { IteratorDemand, type Skippable } from '../../../src/util/iteratorDemand';
// S3Client is now a class with a send method (from our vi.mock above)
// No need for mockImplementation; just use the mock as provided

const opts: S3CollectionStoreOptions = { region: 'us-east-1' };
const bucket = 'test-bucket';
const collection = 'animals';

async function collectCandidates<T>(
  store: S3CollectionStore<T>,
  filter: Record<string, any>,
) {
  const source = await store.iterateCandidates(filter);
  const documents: any[] = [];
  try {
    for await (const document of source) documents.push(document);
  } finally {
    await source.cancel();
  }
  return documents;
}

// Simulate a MongoDB network error
class MongoNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MongoNetworkError';
  }
}

describe('S3CollectionStore', () => {
  let s3sim: S3BucketSimulator;
  let s3Client: { send: (cmd: any) => any };
  beforeEach(() => {
    s3sim = new S3BucketSimulator();
    s3Client = { send: s3sim.handleCommand.bind(s3sim) };
  });

  it('should replace (upsert) a document successfully', async () => {
    const store = new S3CollectionStore(collection, bucket, opts);
    (store as any).s3 = s3Client;
    const doc = { _id: 'testid', name: 'fuzzy', kind: 'cat' };
    await store.replaceOne({ _id: doc._id }, doc);
    expect(s3sim.getFile(`${collection}/data/testid.json`)).toBe(JSON.stringify(doc));
  });

  it('should find a document by _id successfully', async () => {
    const doc = { _id: 'abc123', name: 'fuzzy', kind: 'cat' };
    s3sim.putObject(`${collection}/data/abc123.json`, JSON.stringify(doc));
    const store = new S3CollectionStore(collection, bucket, opts);
    (store as any).s3 = s3Client;
    const found = await collectCandidates(store, { _id: 'abc123' });
    expect(found).toEqual([doc]);
  });

  it('should return [] if document not found by _id', async () => {
    const store = new S3CollectionStore(collection, bucket, opts);
    (store as any).s3 = s3Client;
    const found = await collectCandidates(store, { _id: 'notfound' });
    expect(found).toEqual([]);
  });

  it('iterates documents with bounded concurrency in key order', async () => {
    const store = new S3CollectionStore<{ name: string }>(collection, bucket, opts);
    const loadRecordByKey = vi.fn(async (key: string) => {
      const id = key.split('/').at(-1)!.replace('.json', '');
      return { _id: id, name: id };
    });
    (store as any).loadRecordByKey = loadRecordByKey;

    const iterator = (store as any).iterateTheseDocuments(
      toCancellableIterable([
        `${collection}/data/first.json`,
        `${collection}/data/second.json`,
        `${collection}/data/third.json`,
      ]),
    );

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { _id: 'first', name: 'first' },
    });
    expect(loadRecordByKey).toHaveBeenCalledTimes(3);

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { _id: 'second', name: 'second' },
    });
    expect(loadRecordByKey).toHaveBeenCalledTimes(3);
    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { _id: 'third', name: 'third' },
    });
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it('preserves key order when later documents complete first', async () => {
    const store = new S3CollectionStore<{ name: string }>(
      collection,
      bucket,
      { ...opts, documentLoadConcurrency: 3 },
    );
    const releases = new Map<string, () => void>();
    (store as any).loadRecordByKey = vi.fn(async (
      key: string,
    ): Promise<{ _id: string; name: string }> => {
      await new Promise<void>(resolve => {
        releases.set(key, resolve);
      });
      return { _id: key, name: key };
    });
    const iterator = (store as any).iterateTheseDocuments(
      toCancellableIterable(['first', 'second', 'third', 'fourth']),
    );
    const first = iterator.next();
    await vi.waitFor(() => expect(releases.size).toBe(3));

    releases.get('third')!();
    releases.get('second')!();
    await Promise.resolve();
    releases.get('first')!();

    await expect(first).resolves.toEqual({
      done: false,
      value: { _id: 'first', name: 'first' },
    });
    await vi.waitFor(() => expect(releases.size).toBe(4));
    releases.get('fourth')!();
    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { _id: 'second', name: 'second' },
    });
    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { _id: 'third', name: 'third' },
    });
    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { _id: 'fourth', name: 'fourth' },
    });
  });

  it('uses the configured document concurrency as the iterator window', async () => {
    const store = new S3CollectionStore<{ name: string }>(
      collection,
      bucket,
      { ...opts, documentLoadConcurrency: 3 },
    );
    const loadRecordByKey = vi.fn(async (key: string) => ({
      _id: key.split('/').at(-1)!.replace('.json', ''),
      name: key,
    }));
    (store as any).loadRecordByKey = loadRecordByKey;
    let position = 0;
    const keys = {
      async next() {
        if (position >= 10) return { done: true as const, value: undefined };
        return {
          done: false as const,
          value: `${collection}/data/${position++}.json`,
        };
      },
      async cancel() {
        return;
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    const iterator = (store as any).iterateTheseDocuments(keys);

    await iterator.next();
    expect(loadRecordByKey).toHaveBeenCalledTimes(4);
  });

  it('stops document refill and closes keys when cancelled', async () => {
    const store = new S3CollectionStore<{ name: string }>(
      collection,
      bucket,
      { ...opts, documentLoadConcurrency: 2 },
    );
    const loadRecordByKey = vi.fn(async (key: string) => ({
      _id: key.split('/').at(-1)!.replace('.json', ''),
      name: key,
    }));
    (store as any).loadRecordByKey = loadRecordByKey;
    let position = 0;
    const closeKeys = vi.fn((): IteratorResult<string> =>
      ({ done: true, value: undefined }));
    const keys: Iterable<string> = {
      [Symbol.iterator]() {
        return {
          next(): IteratorResult<string> {
            if (position >= 10) return { done: true, value: undefined };
            return {
              done: false,
              value: `${collection}/data/${position++}.json`,
            };
          },
          return: closeKeys,
        };
      },
    };
    const iterator = (store as any).iterateTheseDocuments(
      toCancellableIterable(keys),
    );

    await expect(iterator.next()).resolves.toMatchObject({ done: false });
    expect(loadRecordByKey).toHaveBeenCalledTimes(3);

    await iterator.cancel();
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
    expect(loadRecordByKey).toHaveBeenCalledTimes(3);
    expect(closeKeys).toHaveBeenCalledTimes(1);
  });

  it('refills skipped limited-demand slots without exceeding remaining demand', async () => {
    const store = new S3CollectionStore<{ name: string }>(
      collection,
      bucket,
      { ...opts, documentLoadConcurrency: 3 },
    );
    const loadRecordByKey = vi.fn(async (key: string) => ({
      _id: key,
      name: key,
    }));
    (store as any).loadRecordByKey = loadRecordByKey;
    const iterator = (store as any).iterateTheseDocuments(
      toCancellableIterable(['one', 'two', 'three', 'four', 'five']),
      3,
      false,
    );
    const demand = new IteratorDemand(iterator, 3);
    iterator.useDemand(demand);
    await vi.waitFor(() => expect(loadRecordByKey).toHaveBeenCalledTimes(3));
    const first = await iterator.next();
    const skipped = demand.item(first.value) as Skippable<
      { _id: string; name: string }
    >;

    skipped.skip();
    await vi.waitFor(() => expect(loadRecordByKey).toHaveBeenCalledTimes(4));

    const second = demand.item((await iterator.next()).value) as Skippable<
      { _id: string; name: string }
    >;
    await second.accept();
    expect(loadRecordByKey).toHaveBeenCalledTimes(4);
  });

  it('aborts and drains active document reads before cancellation resolves', async () => {
    const store = new S3CollectionStore<{ name: string }>(
      collection,
      bucket,
      { ...opts, documentLoadConcurrency: 2 },
    );
    const signals: AbortSignal[] = [];
    let release!: () => void;
    const settled = new Promise<void>(resolve => {
      release = resolve;
    });
    (store as any).loadRecordByKey = vi.fn(
      async (key: string, signal: AbortSignal) => {
        signals.push(signal);
        await settled;
        return { _id: key, name: key };
      },
    );
    const iterator = (store as any).iterateTheseDocuments(
      toCancellableIterable(['one', 'two', 'three']),
    );
    const next = iterator.next();
    await Promise.resolve();
    let cancelled = false;
    const cancellation = iterator.cancel().then(() => {
      cancelled = true;
    });

    await Promise.resolve();
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(cancelled).toBe(false);
    release();
    await cancellation;
    await expect(next).resolves.toEqual({ done: true, value: undefined });
  });

  it('keeps eager document loading fully concurrent', async () => {
    const store = new S3CollectionStore<{ name: string }>(collection, bucket, opts);
    let active = 0;
    let maxActive = 0;
    (store as any).loadRecordByKey = vi.fn(async (key: string) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      const id = key.split('/').at(-1)!.replace('.json', '');
      return { _id: id, name: id };
    });

    await (store as any).loadTheseDocuments([
      `${collection}/data/one.json`,
      `${collection}/data/two.json`,
      `${collection}/data/three.json`,
      `${collection}/data/four.json`,
    ]);

    expect(maxActive).toBe(4);
  });

  // it('should throw a MongoDB compatible error on S3 command/network failure', async () => {
  //   // Simulate a real AWS SDK v3 network error
  //   const error = new Error('connect ETIMEDOUT');
  //   (error as any).name = 'TimeoutError';
  //   mockSend.mockImplementation((cmd) => {
  //     // Log every call to mockSend for debugging
  //     // eslint-disable-next-line no-console
  //     console.log('mockSend called with:', cmd.constructor.name, cmd.input);
  //     // Only throw the error for GetObjectCommand with the expected key
  //     if (
  //       cmd instanceof GetObjectCommand &&
  //       cmd.input &&
  //       cmd.input.Key === `${collection}/data/fail.json`
  //     ) {
  //       throw error;
  //     }
  //     // Otherwise, return a dummy value
  //     return {};
  //   });
  //   const store = new S3CollectionStore(collection, bucket, opts);
  //   try {
  //     await store.find({ _id: 'fail' });
  //   } catch (err) {
  //     // Log the error and stack trace for debugging
  //     // eslint-disable-next-line no-console
  //     console.error('Caught error:', err);
  //     if (err && err.stack) {
  //       // eslint-disable-next-line no-console
  //       console.error('Stack trace:', err.stack);
  //     }
  //     throw err;
  //   }
  //   await expect(store.find({ _id: 'fail' })).rejects.toThrowError(MongoNetworkError);
  //   await expect(store.find({ _id: 'fail' })).rejects.toThrow(/connect ETIMEDOUT/);
  // });

  it('should throw Store is closed after close()', async () => {
    const store = new S3CollectionStore(collection, bucket, opts);
    await store.close();
    await expect(store.replaceOne({ _id: 'fuzzy' }, { _id: 'fuzzy', name: 'fuzzy' })).rejects.toThrow('Store is closed');
    await expect(store.iterateCandidates({ _id: 'abc' })).rejects.toThrow('Store is closed');
  });

  it('can insert and delete a document by _id', async () => {
    const store = new S3CollectionStore(collection, bucket, opts);
    (store as any).s3 = s3Client;
    const doc = { _id: 'del1', foo: 123 };
    await store.replaceOne({ _id: doc._id }, doc);
    // Confirm present
    expect(s3sim.getFile(`${collection}/data/del1.json`)).toBe(JSON.stringify(doc));
    // Delete
    await store.deleteOne(doc);
    // Should be gone
    expect(s3sim.getFile(`${collection}/data/del1.json`)).toBeUndefined();
  });
});
