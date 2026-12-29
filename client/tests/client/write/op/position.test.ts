import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Queue = {
  _id?: string;
  category?: string;
  jobs?: unknown[];
  label?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Queue>('push_position_queues');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$push $position update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} inserts values at positive and negative positions`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'queue-1',
          category: 'night',
          jobs: [40, 50, 60, 100],
        });

        await collection[method](
          { category: 'night' },
          { $push: { jobs: { $each: [10, 20], $position: 2 } } },
        );
        await collection[method](
          { category: 'night' },
          { $push: { jobs: { $each: [80, 90], $position: -2 } } },
        );

        expect(await collection.findOne({ _id: 'queue-1' })).toMatchObject({
          jobs: [40, 50, 10, 20, 80, 90, 60, 100],
        });
      });

      it(`${method} appends or prepends out-of-range positions and treats empty $each as a no-op`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'queue-1', jobs: ['middle'] });

        await collection[method](
          { _id: 'queue-1' },
          { $push: { jobs: { $each: ['last'], $position: 20 } } },
        );
        await collection[method](
          { _id: 'queue-1' },
          { $push: { jobs: { $each: ['first'], $position: -20 } } },
        );
        const unchanged = await collection[method](
          { _id: 'queue-1' },
          { $push: { jobs: { $each: [], $position: 1 } } },
        );

        expect(unchanged).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection.findOne({ _id: 'queue-1' })).toMatchObject({
          jobs: ['first', 'middle', 'last'],
        });
      });

      it(`${method} pushes modifier-shaped objects literally without $each and supports upsert`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'queue-1', jobs: ['middle'] });

        await collection[method](
          { _id: 'queue-1' },
          { $push: { jobs: { $position: 0 } } },
        );
        expect(await collection.findOne({ _id: 'queue-1' })).toMatchObject({
          jobs: ['middle', { $position: 0 }],
        });

        const result = await collection[method](
          { _id: 'queue-2', category: 'day' },
          { $push: { jobs: { $each: ['late', 'early'], $position: 0 } } },
          { upsert: true },
        );
        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'queue-2',
        });
        expect(await collection.findOne({ _id: 'queue-2' })).toMatchObject({
          jobs: ['late', 'early'],
        });
      });

      it(`${method} rejects invalid positions and non-array targets without changes`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'queue-1',
          jobs: ['middle'],
          label: 'fixed',
        });

        await expect(collection[method](
          { _id: 'queue-1' },
          { $push: { jobs: { $each: ['first'], $position: 1.5 } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'queue-1' },
          { $push: { label: { $each: ['changed'], $position: 0 } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

        expect(await collection.findOne({ _id: 'queue-1' })).toEqual({
          _id: 'queue-1',
          jobs: ['middle'],
          label: 'fixed',
        });
      });
    }

    it('maintains indexed array values during updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ jobs: 1 });
      await collection.insertMany([
        { _id: 'queue-1', category: 'night', jobs: ['middle'] },
        { _id: 'queue-2', category: 'night', jobs: ['middle'] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'night' },
        { $push: { jobs: { $each: ['first'], $position: 0 } } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/jobs_1/'),
        )).toBe(true);
      }
      expect(await collection.find({ jobs: 'first' }).toArray()).toHaveLength(2);
    });
  });
}
