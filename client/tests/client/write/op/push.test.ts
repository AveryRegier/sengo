import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  tags?: unknown[];
  details?: {
    notes?: unknown[];
  };
  label?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('push_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$push update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} appends whole values and creates missing nested arrays`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          tags: ['savory'],
        });

        const result = await collection[method](
          { _id: 'recipe-1' },
          { $push: { tags: ['quick', 'fresh'], 'details.notes': 'first' } },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          tags: ['savory', ['quick', 'fresh']],
          details: { notes: ['first'] },
        });
      });

      it(`${method} applies $push during upsert`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', category: 'salad' },
          { $push: { tags: 'fresh' } },
          { upsert: true },
        );

        expect(result).toMatchObject({ upsertedCount: 1, upsertedId: 'recipe-1' });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          category: 'salad',
          tags: ['fresh'],
        });
      });

      it(`${method} rejects non-array targets and unsupported modifiers without changing documents`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', tags: ['savory'], label: 'fixed' });

        await expect(collection[method](
          { _id: 'recipe-1' },
          { $push: { label: 'new' } },
        )).rejects.toMatchObject({ name: 'MongoServerError' });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $push: { tags: { $each: ['new'] } } },
        )).rejects.toMatchObject({ name: 'MongoServerError' });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          tags: ['savory'],
          label: 'fixed',
        });
      });

      it(`${method} treats an empty operand as a no-op`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', tags: ['savory'] });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $push: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });
    }

    it('maintains indexed array values for updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ tags: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup', tags: ['savory'] },
        { _id: 'recipe-2', category: 'soup', tags: ['savory'] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $push: { tags: 'fresh' } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      expect(await collection.find({ tags: 'fresh' }).toArray()).toHaveLength(2);
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/tags_1/'),
        )).toBe(true);
      }
    });
  });
}
