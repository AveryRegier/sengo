import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  title?: string;
  name?: string;
  destination?: string;
  old?: string;
  invalid?: unknown;
  details?: {
    label?: string;
    keep?: boolean;
    name?: string;
    destination?: string;
  };
  steps?: Array<{ label?: string; renamed?: string }>;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('rename_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$rename update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} moves fields into and out of embedded documents`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'soup',
          title: 'Soup',
          destination: 'stove',
          details: { label: 'old', keep: true },
        });

        const result = await collection[method](
          { category: 'soup' },
          {
            $rename: {
              title: 'details.name',
              'details.label': 'name',
              destination: 'details.destination',
            },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          category: 'soup',
          name: 'old',
          details: {
            keep: true,
            name: 'Soup',
            destination: 'stove',
          },
        });
      });

      it(`${method} overwrites the destination and does nothing for missing or empty sources`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          title: 'Soup',
          name: 'Old name',
        });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $rename: { title: 'name' } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          name: 'Soup',
        });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $rename: { missing: 'name' } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $rename: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          name: 'Soup',
        });
      });

      it(`${method} applies $rename during upsert`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', old: 'Soup', category: 'soup' },
          { $rename: { old: 'title' } },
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
          category: 'soup',
          title: 'Soup',
        });
      });

      it(`${method} rejects invalid paths and immutable _id changes without changing documents`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          title: 'Soup',
          steps: [{ label: 'mix' }],
        });

        await expect(collection[method](
          { _id: 'recipe-1' },
          { $rename: { title: 'title' } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $rename: { title: 4 as unknown as string } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $rename: { 'steps.0.label': 'steps.0.renamed' } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $rename: { title: '_id' } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 66 });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $rename: { _id: 'oldId' } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 66 });

        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          title: 'Soup',
          steps: [{ label: 'mix' }],
        });
      });

      it(`${method} returns zero counts when no documents match`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', title: 'Soup' });

        expect(await collection[method](
          { category: 'missing' },
          { $rename: { title: 'name' } },
        )).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        });
      });
    }

    it('maintains source and destination indexes during updateMany', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ title: 1 });
      await collection.createIndex({ name: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup', title: 'Tomato' },
        { _id: 'recipe-2', category: 'soup', title: 'Lentil' },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $rename: { title: 'name' } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      simulator.clearLogs();
      expect(await collection.find({ title: 'Tomato' }).toArray()).toHaveLength(0);
      expect(await collection.find({ name: 'Tomato' }).toArray()).toHaveLength(1);
      expect(await collection.find({ name: 'Lentil' }).toArray()).toHaveLength(1);
      if (backend === 's3') {
        const logs = simulator.getLogs();
        expect(logs.filter(
          log => log.command === 'getObject' && log.key.includes('/data/'),
        )).toHaveLength(2);
        expect(logs.some(
          log => log.command === 'getObject' && log.key.includes('/indices/name_1/'),
        )).toBe(true);
      }
    });
  });
}
