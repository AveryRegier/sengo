import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  quantity?: number;
  cost?: number;
  details?: {
    scale?: number;
    missing?: number;
  };
  invalid?: unknown;
  missing?: number;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('mul_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$mul update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} multiplies numeric, nested, fractional, negative, and zero values`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'soup',
          quantity: 3,
          cost: 2.5,
          details: { scale: 8 },
        });

        const result = await collection[method](
          { category: 'soup' },
          {
            $mul: {
              quantity: -2,
              cost: 4,
              'details.scale': 0.5,
              'details.zero': 0,
            },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          category: 'soup',
          quantity: -6,
          cost: 10,
          details: { scale: 4, zero: 0 },
        });
      });

      it(`${method} creates missing fields as zero`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1' });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $mul: { missing: 9, 'details.missing': 2.5 } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          missing: 0,
          details: { missing: 0 },
        });
      });

      it(`${method} rejects nonnumeric fields and operands without changing the document`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          quantity: 4,
          invalid: 'four',
        });

        await expect(collection[method](
          { _id: 'recipe-1' },
          { $mul: { quantity: 2, invalid: 3 } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 14 });
        await expect(collection[method](
          { _id: 'recipe-1' },
          { $mul: { quantity: '2' } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 14 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          quantity: 4,
          invalid: 'four',
        });
      });

      it(`${method} creates zero-valued fields during upsert`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', category: 'soup' },
          { $mul: { quantity: 2.5, 'details.scale': 3 } },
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
          quantity: 0,
          details: { scale: 0 },
        });
      });

      it(`${method} treats empty operands as no-ops and returns zero counts for no matches`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', quantity: 4 });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $mul: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { category: 'missing' },
          { $mul: { quantity: 2 } },
        )).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          quantity: 4,
        });
      });
    }

    it('maintains indexed values and loads only candidate documents after updateMany', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ quantity: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup', quantity: 2 },
        { _id: 'recipe-2', category: 'soup', quantity: 3 },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $mul: { quantity: 3 } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      simulator.clearLogs();
      expect(await collection.find({ quantity: 6 }).toArray()).toHaveLength(1);
      expect(await collection.find({ quantity: 9 }).toArray()).toHaveLength(1);
      if (backend === 's3') {
        const logs = simulator.getLogs();
        expect(logs.filter(
          log => log.command === 'getObject' && log.key.includes('/data/'),
        )).toHaveLength(2);
        expect(logs.some(
          log => log.command === 'getObject' && log.key.includes('/indices/quantity_1/'),
        )).toBe(true);
      }
    });
  });
}
