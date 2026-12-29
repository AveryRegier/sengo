import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  steps?: unknown[];
  details?: {
    tags?: unknown[];
  };
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('pop_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$pop update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} removes first and last values and leaves empty arrays`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'lunch',
          steps: ['prep', 'mix', 'serve'],
          details: { tags: ['warm'] },
        });

        const first = await collection[method](
          { category: 'lunch' },
          { $pop: { steps: -1, 'details.tags': 1 } },
        );
        expect(first).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          steps: ['mix', 'serve'],
          details: { tags: [] },
        });

        const last = await collection[method](
          { category: 'lunch' },
          { $pop: { steps: 1 } },
        );
        expect(last).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          steps: ['mix'],
        });
      });

      it(`${method} treats empty arrays, missing fields, and empty operands as no-ops`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', steps: [] });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $pop: { steps: 1 } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $pop: { missing: -1 } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $pop: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });

      it(`${method} rejects invalid directions and non-array targets without changing documents`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'fixed',
          steps: ['prep', 'serve'],
        });

        for (const direction of [0, 2, -2, '1']) {
          await expect(collection[method](
            { _id: 'recipe-1' },
            { $pop: { steps: direction } },
          )).rejects.toMatchObject({ name: 'MongoServerError', code: 9 });
        }
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $pop: { category: 1 } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 14 });

        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          category: 'fixed',
          steps: ['prep', 'serve'],
        });
      });

      it(`${method} supports upsert without creating a missing array`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', category: 'starter' },
          { $pop: { steps: -1 } },
          { upsert: true },
        );

        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'recipe-1',
        });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          category: 'starter',
        });
      });
    }

    it('maintains indexed array values for updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ steps: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'lunch', steps: ['prep', 'warm'] },
        { _id: 'recipe-2', category: 'lunch', steps: ['mix', 'warm'] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'lunch' },
        { $pop: { steps: 1 } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      expect(await collection.find({ steps: 'warm' }).toArray()).toHaveLength(0);
      expect(await collection.find({ steps: 'prep' }).toArray()).toHaveLength(1);
      expect(await collection.find({ steps: 'mix' }).toArray()).toHaveLength(1);
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/steps_1/'),
        )).toBe(true);
      }
    });
  });
}
