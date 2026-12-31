import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { SengoCollection } from '../../../src/client/collection';
import { MongoInvalidArgumentError, MongoServerError } from '../../../src/errors';
import type { CursorFlag, WithId } from '../../../src/types';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  name: string;
  cuisine: string;
  prepMinutes: number;
  rating: number;
};

const NATURAL_NAMES = ['Risotto', 'Tagine', 'Ramen', 'Paella', 'Gyoza'];
const CURSOR_FLAGS: CursorFlag[] = [
  'tailable',
  'oplogReplay',
  'noCursorTimeout',
  'awaitData',
  'exhaust',
  'partial',
];

describe('Cursor conveniences', () => {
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

    for (const fixture of [
      { name: 'Risotto', cuisine: 'Italian', prepMinutes: 35, rating: 4.2 },
      { name: 'Tagine', cuisine: 'Moroccan', prepMinutes: 50, rating: 4.5 },
      { name: 'Ramen', cuisine: 'Japanese', prepMinutes: 25, rating: 4.8 },
      { name: 'Paella', cuisine: 'Spanish', prepMinutes: 60, rating: 4.6 },
      { name: 'Gyoza', cuisine: 'Japanese', prepMinutes: 20, rating: 4.3 },
    ]) {
      await collection.insertOne(fixture);
    }
    s3sim.clearLogs();
  });

  describe('clone', () => {
    it('returns a distinct uninitialized cursor with matching options', async () => {
      await collection.createIndex({ prepMinutes: 1 });
      s3sim.clearLogs();
      const source = collection.find({})
        .sort({ prepMinutes: 1 })
        .skip(1)
        .limit(2);

      const cloned = source.clone();

      expect(cloned).not.toBe(source);
      expect(cloned.bufferedCount()).toBe(0);
      expect(s3sim.getLogs()).toEqual([]);
      expect(names(await cloned.toArray())).toEqual(['Ramen', 'Risotto']);
      expect(names(await source.toArray())).toEqual(['Ramen', 'Risotto']);
      expect(documentFetches(s3sim.getLogs())).toHaveLength(4);
    });

    it('does not copy the source position or buffered documents', async () => {
      const source = collection.find({});
      expect((await source.next())?.name).toBe('Risotto');
      expect(source.bufferedCount()).toBe(0);

      const cloned = source.clone();

      expect(cloned.bufferedCount()).toBe(0);
      expect(names(await cloned.toArray())).toEqual(NATURAL_NAMES);
      expect(names(await source.toArray())).toEqual(['Tagine', 'Ramen', 'Paella', 'Gyoza']);
    });

    it('can clone an exhausted cursor', async () => {
      const source = collection.find({ cuisine: 'Japanese' });
      expect(names(await source.toArray())).toEqual(['Ramen', 'Gyoza']);

      expect(names(await source.clone().toArray())).toEqual(['Ramen', 'Gyoza']);
    });
  });

  describe('rewind', () => {
    it('restarts a cursor from the beginning and preserves options', async () => {
      await collection.createIndex({ prepMinutes: 1 });
      s3sim.clearLogs();
      const cursor = collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2);

      expect((await cursor.next())?.name).toBe('Gyoza');
      expect(cursor.rewind()).toBeUndefined();
      expect(cursor.bufferedCount()).toBe(0);
      expect(names(await cursor.toArray())).toEqual(['Gyoza', 'Ramen']);
      expect(documentFetches(s3sim.getLogs())).toHaveLength(4);
    });

    it('restarts exhausted and explicitly closed cursors', async () => {
      const cursor = collection.find({ cuisine: 'Japanese' });
      expect(names(await cursor.toArray())).toEqual(['Ramen', 'Gyoza']);
      cursor.rewind();
      expect(names(await cursor.toArray())).toEqual(['Ramen', 'Gyoza']);

      await cursor.close();
      cursor.rewind();
      expect(names(await cursor.toArray())).toEqual(['Ramen', 'Gyoza']);
    });

    it('resets a mapped cursor without losing its transform', async () => {
      const cursor = collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2)
        .map(doc => doc.name);

      expect(await cursor.next()).toBe('Gyoza');
      cursor.rewind();
      expect(await cursor.toArray()).toEqual(['Gyoza', 'Ramen']);
    });
  });

  describe('stream', () => {
    it('returns an object-mode Node.js readable stream', async () => {
      const stream = collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2)
        .stream();

      expect(stream).toBeInstanceOf(Readable);
      expect(stream.readableObjectMode).toBe(true);
      const streamed = [];
      for await (const doc of stream as AsyncIterable<WithId<Recipe>>) {
        streamed.push(doc.name);
      }
      expect(streamed).toEqual(['Gyoza', 'Ramen']);
    });

    it('streams only the remaining documents and consumes the cursor', async () => {
      const cursor = collection.find({});
      expect((await cursor.next())?.name).toBe('Risotto');

      const streamed = [];
      for await (const doc of cursor.stream()) {
        streamed.push(doc.name);
      }

      expect(streamed).toEqual(['Tagine', 'Ramen', 'Paella', 'Gyoza']);
      expect(await cursor.toArray()).toEqual([]);
      expect(await cursor.isExhausted()).toBe(true);
    });

    it('defers S3 reads until stream consumption and keeps index limits efficient', async () => {
      await collection.createIndex({ prepMinutes: 1 });
      s3sim.clearLogs();
      const cursor = collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2);

      const stream = cursor.stream();

      expect(s3sim.getLogs()).toEqual([]);
      const streamed = [];
      for await (const doc of stream) {
        streamed.push(doc.name);
      }
      expect(streamed).toEqual(['Gyoza', 'Ramen']);
      expect(documentFetches(s3sim.getLogs())).toHaveLength(2);
    });
  });

  describe('bufferedCount', () => {
    it('tracks unloaded, buffered, consumed, and exhausted state', async () => {
      const cursor = collection.find({});

      expect(cursor.bufferedCount()).toBe(0);
      expect(await cursor.hasNext()).toBe(true);
      expect(cursor.bufferedCount()).toBe(1);
      expect((await cursor.next())?.name).toBe('Risotto');
      expect(cursor.bufferedCount()).toBe(0);
      expect(await cursor.toArray()).toHaveLength(4);
      expect(cursor.bufferedCount()).toBe(0);
    });

    it('retains unread buffered documents after explicit close', async () => {
      const cursor = collection.find({});
      expect((await cursor.next())?.name).toBe('Risotto');

      await cursor.close();

      expect(cursor.bufferedCount()).toBe(0);
    });
  });

  describe('maxTimeMS', () => {
    it('is chainable and supports zero or a positive limit', async () => {
      const positive = collection.find({ cuisine: 'Japanese' }).sort({ prepMinutes: 1 });
      expect(positive.maxTimeMS(5_000)).toBe(positive);
      expect(names(await positive.toArray())).toEqual(['Gyoza', 'Ramen']);

      const unlimited = collection.find({ name: 'Risotto' });
      expect(unlimited.maxTimeMS(0)).toBe(unlimited);
      expect(names(await unlimited.toArray())).toEqual(['Risotto']);
    });

    it.each([
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2_147_483_648,
    ])('rejects invalid value %s', async value => {
      const cursor = collection.find({});
      const operation = cursor.maxTimeMS(value).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code: 2 });
    });

    it('rejects a non-number value before execution', async () => {
      const cursor = collection.find({});
      await expect(async () => cursor.maxTimeMS('5' as unknown as number).toArray())
        .rejects.toBeInstanceOf(MongoInvalidArgumentError);
    });

    it('rejects mutation after iteration starts', async () => {
      const cursor = collection.find({});
      await cursor.next();

      await expect(async () => cursor.maxTimeMS(100).toArray())
        .rejects.toThrow(/Cursor is already initialized/);
    });

    it('does not change index sort and limit efficiency', async () => {
      await collection.createIndex({ prepMinutes: 1 });
      s3sim.clearLogs();

      const result = await collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2)
        .maxTimeMS(5_000)
        .toArray();

      expect(names(result)).toEqual(['Gyoza', 'Ramen']);
      expect(documentFetches(s3sim.getLogs())).toHaveLength(2);
    });
  });

  describe('cursor flags', () => {
    it('sets, unsets, and chains every supported cursor flag', () => {
      for (const flag of CURSOR_FLAGS) {
        const cursor = collection.find({});
        expect(cursor.addCursorFlag(flag, true)).toBe(cursor);
        expect(cursor.addCursorFlag(flag, false)).toBe(cursor);
      }
    });

    it('does not change an ordinary S3-backed result', async () => {
      const result = await collection.find({})
        .addCursorFlag('noCursorTimeout', true)
        .addCursorFlag('partial', true)
        .toArray();

      expect(names(result)).toEqual(NATURAL_NAMES);
    });

    it('rejects unsupported flag names', async () => {
      const cursor = collection.find({});
      await expect(async () => cursor.addCursorFlag(
        'invalid' as unknown as CursorFlag,
        true,
      ).toArray()).rejects.toBeInstanceOf(MongoInvalidArgumentError);
    });

    it('rejects mutation after iteration starts', async () => {
      const cursor = collection.find({});
      await cursor.next();

      await expect(async () => cursor.addCursorFlag('noCursorTimeout', true).toArray())
        .rejects.toThrow(/Cursor is already initialized/);
    });
  });

  describe('explain', () => {
    it('returns execution statistics by default without consuming the cursor', async () => {
      await collection.createIndex({ prepMinutes: 1 });
      s3sim.clearLogs();
      const cursor = collection.find({})
        .sort({ prepMinutes: 1 })
        .limit(2);

      const explanation = await cursor.explain();

      expect(explanation.ok).toBe(1);
      expect(explanation.queryPlanner).toBeDefined();
      expect(explanation.executionStats).toBeDefined();
      expect(names(explanation.result ?? [])).toEqual(['Gyoza', 'Ramen']);
      expect(explanation.executionStats?.documentsLoaded).toBe(2);
      expect(cursor.bufferedCount()).toBe(0);
      expect(names(await cursor.toArray())).toEqual(['Gyoza', 'Ramen']);
      expect(documentFetches(s3sim.getLogs())).toHaveLength(4);
    });

    it('supports each explicit verbosity while preserving cursor position', async () => {
      const cursor = collection.find({ cuisine: 'Japanese' });
      expect((await cursor.next())?.name).toBe('Ramen');

      for (const verbosity of ['queryPlanner', 'executionStats', 'allPlansExecution'] as const) {
        const explanation = await cursor.explain(verbosity);
        expect(explanation.ok).toBe(1);
        expect(explanation.queryPlanner).toBeDefined();
      }

      expect(names(await cursor.toArray())).toEqual(['Gyoza']);
    });

    it('rejects an invalid verbosity', async () => {
      const cursor = collection.find({});
      const operation = cursor.explain('invalid' as 'queryPlanner');
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code: 2 });
    });
  });
});
