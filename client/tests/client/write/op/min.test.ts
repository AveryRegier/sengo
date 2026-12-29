import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  rating?: number;
  details?: {
    priority?: number;
  };
  publishedAt?: Date;
  mixed?: unknown;
  missing?: number;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('min_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$min update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} keeps smaller values and assigns lesser, nested, missing, and date values`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'soup',
          rating: 8,
          details: { priority: 4 },
          publishedAt: new Date('2025-02-01T00:00:00.000Z'),
          mixed: null,
        });

        const result = await collection[method](
          { category: 'soup' },
          {
            $min: {
              rating: 5,
              'details.priority': 9,
              publishedAt: new Date('2025-01-01T00:00:00.000Z'),
              missing: 3,
              mixed: 7,
            },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          category: 'soup',
          rating: 5,
          details: { priority: 4 },
          publishedAt: new Date('2025-01-01T00:00:00.000Z'),
          mixed: null,
          missing: 3,
        });
      });

      it(`${method} reports unchanged matches for empty operands and values already above the minimum`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', rating: 2 });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $min: { rating: 6 } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'recipe-1' },
          { $min: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
          _id: 'recipe-1',
          rating: 2,
        });
      });

      it(`${method} creates fields during upsert and applies $min to equality-filter fields`, async () => {
        const { collection } = collectionFor(backend);

        const result = await collection[method](
          { _id: 'recipe-1', category: 'soup', rating: 9 },
          { $min: { rating: 6, 'details.priority': 3 } },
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
          rating: 6,
          details: { priority: 3 },
        });
      });

      it(`${method} returns zero counts when no documents match`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', rating: 8 });

        expect(await collection[method](
          { category: 'missing' },
          { $min: { rating: 2 } },
        )).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        });
      });
    }

    it('maintains indexed values and loads only candidate documents after updateMany', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ rating: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup', rating: 9 },
        { _id: 'recipe-2', category: 'soup', rating: 4 },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $min: { rating: 6 } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 1 },
        writeStats: { documentWrites: 1 },
      });
      simulator.clearLogs();
      expect(await collection.find({ rating: 6 }).toArray()).toHaveLength(1);
      expect(await collection.find({ rating: 4 }).toArray()).toHaveLength(1);
      if (backend === 's3') {
        const logs = simulator.getLogs();
        expect(logs.filter(
          log => log.command === 'getObject' && log.key.includes('/data/'),
        )).toHaveLength(2);
        expect(logs.some(
          log => log.command === 'getObject' && log.key.includes('/indices/rating_1/'),
        )).toBe(true);
      }
    });
  });
}
