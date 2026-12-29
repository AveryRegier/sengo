import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  title?: string;
  category?: string;
  tags?: unknown[];
  batches?: unknown[];
  portions?: unknown[];
  details?: {
    labels?: unknown[];
    rating?: number;
  };
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('add_to_set_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$addToSet update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} adds one value, preserves existing duplicates, and creates missing nested arrays`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'soup',
          tags: ['savory', 'shared', 'shared'],
          details: {},
        });

        const added = await collection[method](
          { category: 'soup' },
          { $addToSet: { tags: 'quick', 'details.labels': 'homemade' } },
        );
        expect(added).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          tags: ['savory', 'shared', 'shared', 'quick'],
          details: { labels: ['homemade'] },
        });

        const unchanged = await collection[method](
          { category: 'soup' },
          { $addToSet: { tags: 'quick', 'details.labels': 'homemade' } },
        );
        expect(unchanged).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });

      it(`${method} applies $each and compares array and document values without flattening them`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'breakfast',
          tags: ['shared'],
          batches: [['weekday']],
          portions: [{ size: 1, unit: 'cup' }],
        });

        const added = await collection[method](
          { category: 'breakfast' },
          {
            $addToSet: {
              tags: { $each: ['shared', 'seasonal', 'fresh', 'seasonal'] },
              batches: { $each: [['weekday'], ['weekend']] },
              portions: { unit: 'cup', size: 1 },
            },
          },
        );

        expect(added).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          tags: ['shared', 'seasonal', 'fresh'],
          batches: [['weekday'], ['weekend']],
          portions: [
            { size: 1, unit: 'cup' },
            { unit: 'cup', size: 1 },
          ],
        });

        expect(await collection[method](
          { category: 'breakfast' },
          {
            $addToSet: {
              tags: { $each: ['seasonal', 'fresh'] },
              batches: { $each: [['weekend']] },
              portions: { unit: 'cup', size: 1 },
            },
          },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });

      it(`${method} rejects non-array targets and invalid $each values without changing documents`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'frozen',
          tags: ['original'],
          details: { rating: 5 },
        });

        await expect(collection[method](
          { _id: 'recipe-1' },
          { $addToSet: { 'details.rating': 4 } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $addToSet: { tags: { $each: 'invalid' } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 14 });

        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          tags: ['original'],
          details: { rating: 5 },
        });
      });

      it(`${method} treats empty operands as no-ops and applies $addToSet during upsert`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', category: 'soup', tags: ['warm'] });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $addToSet: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $addToSet: { tags: { $each: [] } } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });

        const result = await collection[method](
          { _id: 'recipe-2', category: 'salad' },
          { $addToSet: { tags: 'fresh' } },
          { upsert: true },
        );
        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'recipe-2',
        });
        expect(await collection.findOne({ _id: 'recipe-2' })).toMatchObject({
          category: 'salad',
          tags: ['fresh'],
        });
      });
    }

    it('maintains indexed array values for updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ tags: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup', tags: ['savory'] },
        { _id: 'recipe-2', category: 'soup', tags: ['savory', 'fresh'] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $addToSet: { tags: { $each: ['fresh', 'seasonal'] } } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      expect(await collection.find({ tags: 'fresh' }).toArray()).toHaveLength(2);
      expect(await collection.find({ tags: 'seasonal' }).toArray()).toHaveLength(2);

      if (backend === 's3') {
        const indexWrites = simulator.getLogs().filter(
          log => log.command === 'putObject' && log.key.includes('/indices/tags_1/'),
        );
        expect(indexWrites.length).toBeGreaterThan(0);
      }
    });
  });
}
