import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  title?: string;
  category?: string;
  details?: Record<string, unknown>;
  steps?: string[];
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('set_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$set update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} sets top-level, nested, and array-position fields`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          title: 'Soup',
          details: { serve: 'hot', note: 'old' },
          steps: ['mix', 'heat'],
        });

        const result = await collection[method](
          { _id: 'recipe-1' },
          {
            $set: {
              title: 'Stew',
              'details.note': 'new',
              'details.rating': 5,
              'steps.0': 'stir',
            },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          title: 'Stew',
          details: { serve: 'hot', note: 'new', rating: 5 },
          steps: ['stir', 'heat'],
        });
      });

      it(`${method} replaces an embedded document and treats an empty operand as a no-op`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          details: { note: 'old', rating: 2 },
        });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $set: { details: { note: 'replacement' } } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          details: { note: 'replacement' },
        });
        expect((await collection.findOne({ _id: 'recipe-1' }))?.details)
          .not.toHaveProperty('rating');

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $set: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });
    }

    it('maintains indexed values for updateMany', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ category: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup' },
        { _id: 'recipe-2', category: 'soup' },
      ]);
      simulator.clearLogs();

      await collection.updateMany(
        { category: 'soup' },
        { $set: { category: 'stew' } },
      );

      expect(await collection.find({ category: 'stew' }).toArray()).toHaveLength(2);
      expect(await collection.find({ category: 'soup' }).toArray()).toHaveLength(0);
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/category_1/'),
        )).toBe(true);
      }
    });
  });
}
