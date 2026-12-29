import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  title?: string;
  category?: string;
  created?: boolean;
  details?: {
    source?: string;
  };
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('set_on_insert_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return collection;
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$setOnInsert update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} ignores $setOnInsert when a document matches`, async () => {
        const collection = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', title: 'Soup' });

        const result = await collection[method](
          { _id: 'recipe-1' },
          { $set: { title: 'Stew' }, $setOnInsert: { created: true } },
          { upsert: true },
        );

        expect(result).toMatchObject({
          matchedCount: 1,
          modifiedCount: 1,
          upsertedCount: 0,
          upsertedId: null,
        });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({ title: 'Stew' });
        expect(await collection.findOne({ _id: 'recipe-1' })).not.toHaveProperty('created');
      });

      it(`${method} applies $setOnInsert only while creating an upserted document`, async () => {
        const collection = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', category: 'salad' },
          {
            $set: { title: 'Fresh' },
            $setOnInsert: { created: true, 'details.source': 'upsert' },
          },
          { upsert: true },
        );

        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'recipe-1',
        });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          category: 'salad',
          title: 'Fresh',
          created: true,
          details: { source: 'upsert' },
        });
      });

      it(`${method} treats an empty $setOnInsert as a no-op`, async () => {
        const collection = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', title: 'Soup' });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $setOnInsert: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({ title: 'Soup' });
      });
    }
  });
}
