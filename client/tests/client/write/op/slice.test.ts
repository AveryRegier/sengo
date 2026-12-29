import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Queue = {
  _id?: string;
  category?: string;
  scores?: unknown[];
  label?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Queue>('push_slice_scores');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$push $slice update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} keeps the first or last elements after appending`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'score-1',
          category: 'weekly',
          scores: [10, 20],
        });

        await collection[method](
          { category: 'weekly' },
          { $push: { scores: { $each: [30, 40], $slice: 3 } } },
        );
        expect(await collection.findOne({ _id: 'score-1' })).toMatchObject({
          scores: [10, 20, 30],
        });

        await collection[method](
          { category: 'weekly' },
          { $push: { scores: { $each: [50, 60], $slice: -3 } } },
        );
        expect(await collection.findOne({ _id: 'score-1' })).toMatchObject({
          scores: [30, 50, 60],
        });
      });

      it(`${method} supports slice-only updates, zero, and literal objects without $each`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'score-1',
          scores: [10, 20, 30, 40],
        });

        await collection[method](
          { _id: 'score-1' },
          { $push: { scores: { $slice: -2, $each: [] } } },
        );
        expect(await collection.findOne({ _id: 'score-1' })).toMatchObject({
          scores: [30, 40],
        });

        await collection[method](
          { _id: 'score-1' },
          { $push: { scores: { $slice: 1 } } },
        );
        expect(await collection.findOne({ _id: 'score-1' })).toMatchObject({
          scores: [30, 40, { $slice: 1 }],
        });

        await collection[method](
          { _id: 'score-1' },
          { $push: { scores: { $each: [], $slice: 0 } } },
        );
        expect(await collection.findOne({ _id: 'score-1' })).toMatchObject({ scores: [] });
      });

      it(`${method} applies $slice during upsert`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'score-1', category: 'weekly' },
          { $push: { scores: { $each: [30, 20, 10], $slice: 2 } } },
          { upsert: true },
        );

        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'score-1',
        });
        expect(await collection.findOne({ _id: 'score-1' })).toMatchObject({
          scores: [30, 20],
        });
      });

      it(`${method} rejects invalid slices and non-array targets without changes`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'score-1',
          scores: [10, 20],
          label: 'fixed',
        });

        await expect(collection[method](
          { _id: 'score-1' },
          { $push: { scores: { $each: [30], $slice: 1.5 } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'score-1' },
          { $push: { label: { $each: ['changed'], $slice: 1 } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

        expect(await collection.findOne({ _id: 'score-1' })).toEqual({
          _id: 'score-1',
          scores: [10, 20],
          label: 'fixed',
        });
      });
    }

    it('maintains indexed array values during updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ scores: 1 });
      await collection.insertMany([
        { _id: 'score-1', category: 'weekly', scores: [10, 20, 30] },
        { _id: 'score-2', category: 'weekly', scores: [20, 30, 40] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'weekly' },
        { $push: { scores: { $each: [50, 60], $slice: -2 } } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/scores_1/'),
        )).toBe(true);
      }
      expect(await collection.find({ scores: 50 }).toArray()).toHaveLength(2);
      expect(await collection.find({ scores: 10 }).toArray()).toHaveLength(0);
    });
  });
}
