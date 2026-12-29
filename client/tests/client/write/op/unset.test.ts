import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  title?: string;
  category?: string;
  details?: {
    note?: string;
    keep?: boolean;
  };
  steps?: Array<string | null>;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('unset_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$unset update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} removes fields, ignores operand values, and preserves array positions`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          title: 'Soup',
          details: { note: 'remove', keep: true },
          steps: ['mix', 'heat'],
        });

        const result = await collection[method](
          { _id: 'recipe-1' },
          { $unset: { title: 123, 'details.note': false, 'steps.1': '' } },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          details: { keep: true },
          steps: ['mix', null],
        });
        expect(await collection.findOne({ _id: 'recipe-1' })).not.toHaveProperty('title');
        expect((await collection.findOne({ _id: 'recipe-1' }))?.details)
          .not.toHaveProperty('note');
      });

      it(`${method} treats missing fields and an empty operand as no-ops`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', title: 'Soup' });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $unset: { missing: '' } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $unset: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });

      it(`${method} applies $unset during upsert`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', title: 'Soup', category: 'starter' },
          { $unset: { category: '' } },
          { upsert: true },
        );

        expect(result).toMatchObject({ upsertedCount: 1, upsertedId: 'recipe-1' });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({ title: 'Soup' });
        expect(await collection.findOne({ _id: 'recipe-1' })).not.toHaveProperty('category');
      });
    }

    it('removes indexed values during updateMany', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ category: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', title: 'Soup', category: 'starter' },
        { _id: 'recipe-2', title: 'Salad', category: 'starter' },
      ]);
      simulator.clearLogs();

      expect(await collection.updateMany(
        { category: 'starter' },
        { $unset: { category: '' } },
      )).toMatchObject({ matchedCount: 2, modifiedCount: 2 });
      expect(await collection.find({ category: 'starter' }).toArray()).toHaveLength(0);
    });
  });
}
