import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  cuisine?: string;
  servings?: number;
  state?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('bulk_write_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.bulkWrite (${backend})`, () => {
    it('executes mixed operations in order and aggregates every result counter', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ state: 1 });
      await collection.createIndex({ cuisine: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', cuisine: 'Italian', servings: 2, state: 'active' },
        { _id: 'recipe-2', cuisine: 'Italian', servings: 4, state: 'active' },
        { _id: 'recipe-3', cuisine: 'Thai', servings: 3, state: 'archived' },
        { _id: 'recipe-4', cuisine: 'French', servings: 5, state: 'active' },
        { _id: 'recipe-5', cuisine: 'Indian', servings: 1, state: 'archived' },
      ]);
      simulator.clearLogs();

      const result = await collection.bulkWrite([
        {
          insertOne: {
            document: {
              _id: 'recipe-6',
              cuisine: 'Mexican',
              servings: 2,
              state: 'active',
            },
          },
        },
        {
          updateOne: {
            filter: { cuisine: 'Italian' },
            update: { $set: { servings: 8 } },
          },
        },
        {
          updateMany: {
            filter: { state: 'active' },
            update: { $inc: { servings: 1 } },
          },
        },
        {
          replaceOne: {
            filter: { _id: 'recipe-3' },
            replacement: { cuisine: 'Thai', servings: 7, state: 'active' },
          },
        },
        { deleteOne: { filter: { state: 'archived' } } },
        { deleteMany: { filter: { cuisine: 'Italian' } } },
        {
          updateOne: {
            filter: { _id: 'recipe-7' },
            update: { $set: { cuisine: 'Greek' } },
            upsert: true,
          },
        },
        {
          replaceOne: {
            filter: { _id: 'recipe-8' },
            replacement: { cuisine: 'Peruvian', servings: 3 },
            upsert: true,
          },
        },
      ]);

      expect(result).toEqual({
        acknowledged: true,
        insertedCount: 1,
        insertedIds: { 0: 'recipe-6' },
        matchedCount: 6,
        modifiedCount: 6,
        deletedCount: 3,
        upsertedCount: 2,
        upsertedIds: { 6: 'recipe-7', 7: 'recipe-8' },
      });
      const operationLogs = simulator.getLogs();
      expect(await collection.find({}).sort({ _id: 1 }).toArray()).toEqual([
        { _id: 'recipe-3', cuisine: 'Thai', servings: 7, state: 'active' },
        { _id: 'recipe-4', cuisine: 'French', servings: 6, state: 'active' },
        { _id: 'recipe-6', cuisine: 'Mexican', servings: 3, state: 'active' },
        { _id: 'recipe-7', cuisine: 'Greek' },
        { _id: 'recipe-8', cuisine: 'Peruvian', servings: 3 },
      ]);

      if (backend === 's3') {
        expect(operationLogs.filter(log =>
          log.key.includes('/indices/') &&
          (log.command === 'putObject' || log.command === 'deleteObject'),
        ).length).toBeGreaterThan(0);
        expect(operationLogs.filter(log =>
          log.command === 'getObject' && log.key.includes('/data/'),
        ).length).toBeLessThanOrEqual(16);
      }
    });

    it('rejects an empty batch and reports zero-count no-match operations', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'recipe-1', cuisine: 'Italian', servings: 2 });

      await expect(collection.bulkWrite([])).rejects.toMatchObject({
        name: 'MongoInvalidArgumentError',
      });

      await expect(collection.bulkWrite([
        {
          updateOne: {
            filter: { _id: 'recipe-1' },
            update: { $set: { servings: 2 } },
          },
        },
        {
          updateMany: {
            filter: { cuisine: 'French' },
            update: { $set: { servings: 3 } },
          },
        },
        { deleteMany: { filter: { cuisine: 'Missing' } } },
      ])).resolves.toEqual({
        acknowledged: true,
        insertedCount: 0,
        insertedIds: {},
        matchedCount: 1,
        modifiedCount: 0,
        deletedCount: 0,
        upsertedCount: 0,
        upsertedIds: {},
      });
    });

    it('stops ordered execution at the first error and exposes partial aggregate counts', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'existing', cuisine: 'Italian', servings: 1 });

      await expect(collection.bulkWrite([
        { insertOne: { document: { _id: 'before', cuisine: 'Thai', servings: 2 } } },
        {
          updateOne: {
            filter: { _id: 'existing' },
            update: { $inc: { servings: 1 } },
          },
        },
        { insertOne: { document: { _id: 'existing', cuisine: 'Duplicate', servings: 3 } } },
        { insertOne: { document: { _id: 'after', cuisine: 'French', servings: 4 } } },
        { deleteOne: { filter: { _id: 'before' } } },
      ])).rejects.toMatchObject({
        name: 'MongoBulkWriteError',
        writeErrors: [{ index: 2, code: 11000 }],
        result: {
          acknowledged: true,
          insertedCount: 1,
          matchedCount: 1,
          modifiedCount: 1,
          deletedCount: 0,
          upsertedCount: 0,
          upsertedIds: {},
        },
      });

      expect(await collection.find({}).sort({ _id: 1 }).toArray()).toEqual([
        { _id: 'before', cuisine: 'Thai', servings: 2 },
        { _id: 'existing', cuisine: 'Italian', servings: 2 },
      ]);
      expect(await collection.findOne({ _id: 'after' })).toBeNull();
    });

    it('continues unordered execution after errors and aggregates successful work', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'existing', cuisine: 'Italian', servings: 1 });

      await expect(collection.bulkWrite([
        { insertOne: { document: { _id: 'before', cuisine: 'Thai', servings: 2 } } },
        { insertOne: { document: { _id: 'existing', cuisine: 'Duplicate', servings: 3 } } },
        {
          updateOne: {
            filter: { _id: 'existing' },
            update: { $inc: { servings: 1 } },
          },
        },
        { insertOne: { document: { _id: 'after', cuisine: 'French', servings: 4 } } },
        { deleteOne: { filter: { _id: 'before' } } },
      ], { ordered: false })).rejects.toMatchObject({
        name: 'MongoBulkWriteError',
        writeErrors: [{ index: 1, code: 11000 }],
        result: {
          acknowledged: true,
          insertedCount: 2,
          matchedCount: 1,
          modifiedCount: 1,
          deletedCount: 1,
          upsertedCount: 0,
          upsertedIds: {},
        },
      });

      expect(await collection.find({}).sort({ _id: 1 }).toArray()).toEqual([
        { _id: 'after', cuisine: 'French', servings: 4 },
        { _id: 'existing', cuisine: 'Italian', servings: 2 },
      ]);
    });
  });
}
