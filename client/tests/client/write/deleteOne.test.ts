import { describe, expect, expectTypeOf, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { DeleteResult } from '../../../src/client/write/types';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  cuisine: string;
  rating: number;
  state: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient()
    .db(backend)
    .collection<Recipe>('delete_one_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.deleteOne (${backend})`, () => {
    it('returns an acknowledged result after deleting one matching document', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'recipe-1', cuisine: 'Italian', rating: 2, state: 'archived' },
        { _id: 'recipe-2', cuisine: 'Italian', rating: 5, state: 'active' },
        { _id: 'recipe-3', cuisine: 'Thai', rating: 4, state: 'archived' },
      ]);
      const expected: DeleteResult = { acknowledged: true, deletedCount: 1 };

      const result = await collection.deleteOne({
        state: 'archived',
        rating: { $lt: 3 },
      });

      expectTypeOf(result).toEqualTypeOf<{
        acknowledged: true;
        deletedCount: number;
      }>();
      expect(result).toEqual(expected);
      expect(await collection.findOne({ _id: 'recipe-1' })).toBeNull();
      expect(await collection.findOne({ _id: 'recipe-3' })).not.toBeNull();
    });

    it('returns an acknowledged zero result when no document matches', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'recipe-1',
        cuisine: 'Italian',
        rating: 2,
        state: 'active',
      });

      const result = await collection.deleteOne({ state: 'missing' });

      const expected: DeleteResult = { acknowledged: true, deletedCount: 0 };
      expect(result).toEqual(expected);
      expect(await collection.findOne({ _id: 'recipe-1' })).not.toBeNull();
    });
  });
}

describe('SengoCollection.deleteOne S3 integration', () => {
  it('returns the acknowledged result through explain with one candidate read', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ state: 1, rating: 1 });
    await collection.insertMany([
      { _id: 'recipe-1', cuisine: 'Italian', rating: 2, state: 'archived' },
      { _id: 'recipe-2', cuisine: 'Thai', rating: 5, state: 'archived' },
    ]);
    simulator.clearLogs();

    const explain = await collection.deleteOne(
      { state: 'archived' },
      { explain: 'executionStats' },
    );

    const expected: DeleteResult = { acknowledged: true, deletedCount: 1 };
    expect(explain.result).toEqual(expected);
    expect(explain.writeStats).toMatchObject({ documentWrites: 1 });
    expect(simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
    expect(await collection.countDocuments({ state: 'archived' })).toBe(1);
  });
});
