import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  servings?: number;
  score?: {
    reviews?: number;
    likes?: number;
  };
  invalid?: unknown;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('inc_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$inc update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} increments existing values and creates missing fields`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          servings: 4,
          score: { reviews: 2 },
        });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $inc: { servings: -1, 'score.reviews': 3, 'score.likes': 5 } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          servings: 3,
          score: { reviews: 5, likes: 5 },
        });
      });

      it(`${method} creates numeric fields during upsert`, async () => {
        const { collection } = collectionFor(backend);

        expect(await collection[method](
          { _id: 'recipe-1', category: 'soup' },
          { $inc: { servings: 2, 'score.reviews': 4 } },
          { upsert: true },
        )).toMatchObject({ upsertedCount: 1, upsertedId: 'recipe-1' });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          category: 'soup',
          servings: 2,
          score: { reviews: 4 },
        });
      });

      it(`${method} rejects nonnumeric fields and operands without changing the document`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', servings: 4, invalid: 'four' });

        await expect(collection[method](
          { _id: 'recipe-1' },
          { $inc: { invalid: 1 } },
        )).rejects.toMatchObject({ name: 'MongoServerError' });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $inc: { servings: 'one' as unknown as number } },
        )).rejects.toMatchObject({ name: 'MongoServerError' });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          servings: 4,
          invalid: 'four',
        });
      });

      it(`${method} treats an empty operand as a no-op`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', servings: 4 });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $inc: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });
    }

    it('maintains indexed numeric values and reports updateMany write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ servings: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup', servings: 2 },
        { _id: 'recipe-2', category: 'soup', servings: 2 },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $inc: { servings: 1 } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      expect(await collection.find({ servings: 3 }).toArray()).toHaveLength(2);
    });
  });
}
