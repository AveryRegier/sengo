import { describe, it, expect, beforeEach } from 'vitest';
import { SengoClient } from '../../src/client/client';
import { SengoCollection } from '../../src/client/collection';
import { WithId } from '../../src/types';
import { MongoInvalidArgumentError } from '../../src/errors';
import { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

type Recipe = {
  name: string;
  cuisine: string;
  prepMinutes: number;
  rating: number;
};

// Full public cursor contract this suite encodes.
type ContractCursor<T> = {
  next(): Promise<T | null>;
  toArray(): Promise<T[]>;
  close(): Promise<void>;
  hasNext(): Promise<boolean>;
  tryNext(): Promise<T | null>;
  [Symbol.asyncIterator](): AsyncGenerator<T, void, unknown>;
  forEach(callback: (doc: T) => boolean | void): Promise<void>;
  isClosed(): Promise<boolean>;
  isExhausted(): Promise<boolean>;
  map<U>(transform: (doc: T) => U): ContractCursor<U>;
  project<U = T>(spec: Record<string, 0 | 1>): ContractCursor<U>;
  count(): Promise<number>;
  batchSize(amount: number): ContractCursor<T>;
  sort(spec: unknown): ContractCursor<T>;
  skip(amount: number): ContractCursor<T>;
  limit(amount: number): ContractCursor<T>;
};

const NATURAL_NAMES = ['Risotto', 'Tagine', 'Ramen', 'Paella', 'Gyoza'];
const PREP_ASC = ['Gyoza', 'Ramen', 'Risotto', 'Tagine', 'Paella'];
const PREP_DESC = ['Paella', 'Tagine', 'Risotto', 'Ramen', 'Gyoza'];
const NAME_ASC = ['Gyoza', 'Paella', 'Ramen', 'Risotto', 'Tagine'];
const COMPOUND_CUISINE_ASC_PREP_DESC = ['Risotto', 'Ramen', 'Gyoza', 'Tagine', 'Paella'];

describe('Cursor contract', () => {
  let s3sim: S3BucketSimulator;
  let collection: SengoCollection<Recipe>;

  const names = (docs: WithId<Recipe>[]) => docs.map(doc => doc.name);
  const documentFetches = (logs: any[]) =>
    logs.filter(log => log.command === 'getObject' && log.key.includes('/data/'));

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    const s3Client = { send: s3sim.handleCommand.bind(s3sim) };
    const client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('recipes');
    (collection.store as any).s3 = s3Client;

    const fixtures: Recipe[] = [
      { name: 'Risotto', cuisine: 'Italian', prepMinutes: 35, rating: 4.2 },
      { name: 'Tagine', cuisine: 'Moroccan', prepMinutes: 50, rating: 4.5 },
      { name: 'Ramen', cuisine: 'Japanese', prepMinutes: 25, rating: 4.8 },
      { name: 'Paella', cuisine: 'Spanish', prepMinutes: 60, rating: 4.6 },
      { name: 'Gyoza', cuisine: 'Japanese', prepMinutes: 20, rating: 4.3 },
    ];
    for (const fixture of fixtures) {
      await collection.insertOne(fixture);
    }
    s3sim.clearLogs();
  });

  describe('forEach', () => {
    it('visits every document in order and exhausts the cursor', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const visited: string[] = [];
      await cursor.forEach(doc => visited.push(doc.name));

      expect(visited).toEqual(NATURAL_NAMES);
      expect(await cursor.toArray()).toEqual([]);
      expect(await cursor.isExhausted()).toBe(true);
      expect(await cursor.isClosed()).toBe(true);
    });

    it('stops when the callback returns false', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const visited: string[] = [];

      await cursor.forEach(doc => {
        visited.push(doc.name);
        return visited.length < 2;
      });

      expect(visited).toEqual(['Risotto', 'Tagine']);
    });

    it('passes the full document to the callback', async () => {
      const cursor = collection.find({ name: 'Ramen' }) as unknown as ContractCursor<WithId<Recipe>>;
      const seen: WithId<Recipe>[] = [];
      await cursor.forEach(doc => seen.push(doc));

      expect(seen.length).toBe(1);
      expect(seen[0].name).toBe('Ramen');
      expect(seen[0].cuisine).toBe('Japanese');
      expect(seen[0].prepMinutes).toBe(25);
      expect(seen[0].rating).toBe(4.8);
      expect(seen[0]._id).toBeDefined();
    });

    it('never calls the callback for an empty result', async () => {
      const cursor = collection.find({ name: 'Nonexistent' }) as unknown as ContractCursor<WithId<Recipe>>;
      let calls = 0;
      await cursor.forEach(() => { calls += 1; });
      expect(calls).toBe(0);
    });

    it('visits only the remaining documents after partial iteration', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const first = await cursor.next();
      expect(first?.name).toBe('Risotto');

      const visited: string[] = [];
      await cursor.forEach(doc => visited.push(doc.name));
      expect(visited).toEqual(['Tagine', 'Ramen', 'Paella', 'Gyoza']);
    });

    it('does not visit documents after the cursor is closed', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();

      const visited: string[] = [];
      await cursor.forEach(doc => visited.push(doc.name));
      expect(visited).toEqual([]);
    });
  });

  describe('isClosed / isExhausted', () => {
    it('fresh cursor: both false', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.isClosed()).toBe(false);
      expect(await cursor.isExhausted()).toBe(false);
    });

    it('after toArray: both true', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.toArray();
      expect(await cursor.isClosed()).toBe(true);
      expect(await cursor.isExhausted()).toBe(true);
    });

    it('after close without consumption: both true', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();
      expect(await cursor.isClosed()).toBe(true);
      expect(await cursor.isExhausted()).toBe(true);
    });

    it('after partial consumption: both false', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.next();
      expect(await cursor.isClosed()).toBe(false);
      expect(await cursor.isExhausted()).toBe(false);
    });

    it('after natural exhaustion: both true', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      while (await cursor.hasNext()) {
        await cursor.next();
      }
      expect(await cursor.isClosed()).toBe(true);
      expect(await cursor.isExhausted()).toBe(true);
    });

    it('empty result after toArray: both true', async () => {
      const cursor = collection.find({ name: 'Nonexistent' }) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.toArray();
      expect(await cursor.isClosed()).toBe(true);
      expect(await cursor.isExhausted()).toBe(true);
    });

    it('fresh cursor over an empty result: both false', async () => {
      const cursor = collection.find({ name: 'Nonexistent' }) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.isClosed()).toBe(false);
      expect(await cursor.isExhausted()).toBe(false);
    });
  });

  describe('map', () => {
    it('returns a cursor that transforms documents', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const mapped = cursor.map(doc => doc.name);
      expect(await mapped.toArray()).toEqual(NATURAL_NAMES);
    });

    it('works together with sort and limit', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const mapped = cursor.sort({ prepMinutes: 1 }).limit(2).map(doc => doc.name);
      expect(await mapped.toArray()).toEqual(['Gyoza', 'Ramen']);
    });

    it('maps an empty result to an empty array', async () => {
      const cursor = collection.find({ name: 'Nonexistent' }) as unknown as ContractCursor<WithId<Recipe>>;
      const mapped = cursor.map(doc => doc.name);
      expect(await mapped.toArray()).toEqual([]);
    });

    it('consuming the mapped cursor also consumes the original cursor', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const mapped = cursor.map(doc => doc.name);
      expect(await mapped.toArray()).toEqual(NATURAL_NAMES);

      expect(await cursor.toArray()).toEqual([]);
      expect(await cursor.isExhausted()).toBe(true);
    });
  });

  describe('project', () => {
    it('includes only requested fields and excludes _id', async () => {
      await collection.createIndex({ prepMinutes: 1 });
      s3sim.clearLogs();
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;

      const result = await cursor
        .sort({ prepMinutes: 1 })
        .limit(2)
        .project<Pick<Recipe, 'name'>>({ _id: 0, name: 1 })
        .toArray();

      expect(result).toEqual([{ name: 'Gyoza' }, { name: 'Ramen' }]);
      expect(documentFetches(s3sim.getLogs())).toHaveLength(2);
    });

    it('excludes requested fields while retaining the other fields', async () => {
      const cursor = collection.find({ cuisine: 'Japanese' }) as unknown as ContractCursor<WithId<Recipe>>;

      const result = await cursor
        .project<Omit<WithId<Recipe>, 'cuisine'>>({ cuisine: 0 })
        .toArray();

      expect(result.map(doc => doc.name)).toEqual(['Ramen', 'Gyoza']);
      expect(result.every(doc => !('cuisine' in doc))).toBe(true);
      expect(result.every(doc => doc._id !== undefined)).toBe(true);
    });
  });

  describe('tryNext', () => {
    it('returns documents and then null after exhaustion', async () => {
      const cursor = collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2) as unknown as ContractCursor<WithId<Recipe>>;

      expect((await cursor.tryNext())?.name).toBe('Gyoza');
      expect((await cursor.tryNext())?.name).toBe('Ramen');
      expect(await cursor.tryNext()).toBeNull();
    });

    it('returns null for an empty result', async () => {
      const cursor = collection.find({ name: 'Nonexistent' }) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.tryNext()).toBeNull();
    });
  });

  describe('batchSize', () => {
    it('preserves ordering and results across cursor batches', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;

      const result = await cursor
        .sort({ prepMinutes: 1 })
        .batchSize(2)
        .toArray();

      expect(names(result)).toEqual(PREP_ASC);
    });
  });

  describe('count', () => {
    it('counts all documents when no filter is given', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.count()).toBe(5);
    });

    it('respects the filter', async () => {
      const cursor = collection.find({ cuisine: 'Japanese' }) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.count()).toBe(2);
    });

    it('applies skip and limit', async () => {
      expect(await (collection.find({}) as unknown as ContractCursor<WithId<Recipe>>).skip(1).limit(2).count()).toBe(2);
      expect(await (collection.find({}) as unknown as ContractCursor<WithId<Recipe>>).skip(99).count()).toBe(0);
      expect(await (collection.find({ cuisine: 'Japanese' }) as unknown as ContractCursor<WithId<Recipe>>).skip(1).count()).toBe(1);
    });

    it('ignores sort', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.sort({ name: -1 }).count()).toBe(5);
    });

    it('works after the cursor is closed', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();
      expect(await cursor.count()).toBe(5);
    });

    it('works after the cursor is exhausted', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.toArray();
      expect(await cursor.count()).toBe(5);
    });

    it('returns 0 for a filter that matches nothing', async () => {
      const cursor = collection.find({ cuisine: 'Fusion' }) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.count()).toBe(0);
    });
  });

  describe('sort', () => {
    it('sorts ascending with object form', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort({ prepMinutes: 1 }).toArray())).toEqual(PREP_ASC);
    });

    it('sorts descending with object form', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort({ prepMinutes: -1 }).toArray())).toEqual(PREP_DESC);
    });

    it('accepts a field name string as ascending', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort('name').toArray())).toEqual(NAME_ASC);
    });

    it('accepts array form', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort([['prepMinutes', -1]]).toArray())).toEqual(PREP_DESC);
    });

    it('sorts by a compound key', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort({ cuisine: 1, prepMinutes: -1 }).toArray())).toEqual(COMPOUND_CUISINE_ASC_PREP_DESC);
    });

    it('uses the last sort when sort is called multiple times', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort({ name: 1 }).sort({ prepMinutes: -1 }).toArray())).toEqual(PREP_DESC);
    });

    it('empty sort object leaves natural order', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.sort({}).toArray())).toEqual(NATURAL_NAMES);
    });

    it('rejects an invalid sort direction', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await expect(cursor.sort({ name: 0 }).toArray()).rejects.toBeInstanceOf(MongoInvalidArgumentError);
      await expect(cursor.sort({ name: 0 }).toArray()).rejects.toThrow(/Invalid sort direction/);
    });

    it('throws when sort is called after iteration started', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.next();
      await expect(cursor.sort({ name: 1 }).toArray()).rejects.toBeInstanceOf(MongoInvalidArgumentError);
      await expect(cursor.sort({ name: 1 }).toArray()).rejects.toThrow(/Cursor is already initialized/);
    });
  });

  describe('skip', () => {
    it('skips the first N documents', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.skip(2).toArray())).toEqual(['Ramen', 'Paella', 'Gyoza']);
    });

    it('skip(0) returns all documents', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.skip(0).toArray())).toEqual(NATURAL_NAMES);
    });

    it('skip beyond the end returns an empty array', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(await cursor.skip(99).toArray()).toEqual([]);
    });

    it('truncates a fractional skip', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.skip(2.9).toArray())).toEqual(['Ramen', 'Paella', 'Gyoza']);
    });

    it('rejects a non-integer skip', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await expect(cursor.skip('2' as unknown as number).toArray()).rejects.toBeInstanceOf(MongoInvalidArgumentError);
      await expect(cursor.skip('2' as unknown as number).toArray()).rejects.toThrow(/requires an integer/);
    });

    it('rejects a negative skip', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await expect(cursor.skip(-1).toArray()).rejects.toThrow(/must be >= 0/);
    });

    it('throws when skip is called after iteration started', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.next();
      await expect(cursor.skip(1).toArray()).rejects.toThrow(/Cursor is already initialized/);
    });
  });

  describe('limit', () => {
    it('limits to the first N documents', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.limit(2).toArray())).toEqual(['Risotto', 'Tagine']);
    });

    it('limit(0) means no limit', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.limit(0).toArray())).toEqual(NATURAL_NAMES);
    });

    it('limit beyond the end returns all documents', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.limit(99).toArray())).toEqual(NATURAL_NAMES);
    });

    it('truncates a fractional limit', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.limit(2.9).toArray())).toEqual(['Risotto', 'Tagine']);
    });

    it('rejects a non-integer limit', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await expect(cursor.limit('2' as unknown as number).toArray()).rejects.toBeInstanceOf(MongoInvalidArgumentError);
      await expect(cursor.limit('2' as unknown as number).toArray()).rejects.toThrow(/requires an integer/);
    });
  });

  describe('sort, skip, and limit together', () => {
    it('applies sort, skip, and limit in the documented order', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      // prepMinutes asc: Gyoza, Ramen, Risotto, Tagine, Paella; skip 1, limit 2
      expect(names(await cursor.sort({ prepMinutes: 1 }).skip(1).limit(2).toArray())).toEqual(['Ramen', 'Risotto']);
    });

    it('chain order does not change the result', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      expect(names(await cursor.limit(2).sort({ prepMinutes: 1 }).skip(1).toArray())).toEqual(['Ramen', 'Risotto']);
    });
  });

  describe('close semantics', () => {
    it('next() after close returns null', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();
      expect(await cursor.next()).toBeNull();
    });

    it('hasNext() after close returns false', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();
      expect(await cursor.hasNext()).toBe(false);
    });

    it('toArray() after close returns an empty array', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();
      expect(await cursor.toArray()).toEqual([]);
    });

    it('close() is idempotent', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.close();
      await expect(cursor.close()).resolves.toBeUndefined();
    });

    it('next() after exhaustion returns null', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.toArray();
      expect(await cursor.next()).toBeNull();
    });

    it('hasNext() after exhaustion returns false', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.toArray();
      expect(await cursor.hasNext()).toBe(false);
    });

    it('close() after exhaustion does not throw', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      await cursor.toArray();
      await expect(cursor.close()).resolves.toBeUndefined();
    });
  });

  describe('S3 efficiency', () => {
    it('loads each document at most once across repeated next() calls', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const seen: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const doc = await cursor.next();
        expect(doc).not.toBeNull();
        seen.push(doc!.name);
      }
      const rest = await cursor.toArray();

      expect([...seen, ...names(rest)]).toEqual(NATURAL_NAMES);
      const docGets = documentFetches(s3sim.getLogs());
      expect(docGets.length).toBe(5);
    });

    it('map() adds no document fetches', async () => {
      const cursor = collection.find({}) as unknown as ContractCursor<WithId<Recipe>>;
      const mapped = cursor.map(doc => doc.name);
      expect(await mapped.toArray()).toEqual(NATURAL_NAMES);

      const docGets = documentFetches(s3sim.getLogs());
      expect(docGets.length).toBe(5);
    });
  });
});
