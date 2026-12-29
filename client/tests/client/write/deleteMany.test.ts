import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  cuisine: string;
  rating: number;
  state: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('delete_many_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.deleteMany (${backend})`, () => {
    it('deletes every document matching the filter and reports the count', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'recipe-1', cuisine: 'Italian', rating: 2, state: 'archived' },
        { _id: 'recipe-2', cuisine: 'Thai', rating: 5, state: 'archived' },
        { _id: 'recipe-3', cuisine: 'French', rating: 4, state: 'active' },
      ]);

      const result = await collection.deleteMany({
        state: 'archived',
        rating: { $lt: 3 },
      });

      expect(result).toEqual({ acknowledged: true, deletedCount: 1 });
      expect(await collection.find({}).sort({ _id: 1 }).toArray()).toEqual([
        { _id: 'recipe-2', cuisine: 'Thai', rating: 5, state: 'archived' },
        { _id: 'recipe-3', cuisine: 'French', rating: 4, state: 'active' },
      ]);
    });

    it('returns zero when no documents match', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'recipe-1',
        cuisine: 'Italian',
        rating: 2,
        state: 'active',
      });

      const result = await collection.deleteMany({ state: 'missing' });

      expect(result).toEqual({ acknowledged: true, deletedCount: 0 });
      expect(await collection.findOne({ _id: 'recipe-1' })).not.toBeNull();
    });

    it('deletes the full collection for an empty filter', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'recipe-1', cuisine: 'Italian', rating: 2, state: 'active' },
        { _id: 'recipe-2', cuisine: 'Thai', rating: 5, state: 'archived' },
      ]);

      const result = await collection.deleteMany({});

      expect(result).toEqual({ acknowledged: true, deletedCount: 2 });
      expect(await collection.countDocuments({})).toBe(0);
    });

    it('rejects filters that are not documents', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'recipe-1',
        cuisine: 'Italian',
        rating: 2,
        state: 'active',
      });

      await expect(collection.deleteMany(null as any)).rejects.toThrow();
      await expect(collection.deleteMany('Italian' as any)).rejects.toThrow();
      expect(await collection.countDocuments({})).toBe(1);
    });
  });
}

describe('SengoCollection.deleteMany S3 integration', () => {
  it('uses indexed candidates, removes every index membership, and frees unique keys', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ cuisine: 1 }, { unique: true });
    await collection.createIndex({ cuisine: 1, rating: 1 });
    await collection.insertMany([
      { _id: 'recipe-1', cuisine: 'Italian', rating: 2, state: 'archived' },
      { _id: 'recipe-2', cuisine: 'Thai', rating: 5, state: 'archived' },
      { _id: 'recipe-3', cuisine: 'French', rating: 4, state: 'active' },
    ]);
    simulator.clearLogs();

    const explain = await collection.deleteMany(
      { cuisine: { $in: ['Italian', 'Thai'] } },
      { explain: 'executionStats' },
    );

    expect(explain).toMatchObject({
      result: { acknowledged: true, deletedCount: 2 },
      writeStats: {
        documentWrites: 2,
        indexEntryUpdatesCount: 4,
      },
    });
    const operationLogs = simulator.getLogs();
    expect(operationLogs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
    expect(operationLogs.filter(log =>
      log.command === 'deleteObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
    expect(operationLogs.filter(log =>
      log.key.includes('/indices/') &&
      (log.command === 'putObject' || log.command === 'deleteObject'),
    )).toHaveLength(4);

    expect(await collection.find({ cuisine: 'Italian' }).toArray()).toHaveLength(0);
    expect(await collection.find({ cuisine: 'Thai' }).toArray()).toHaveLength(0);
    expect(await collection.findOne({ _id: 'recipe-3' })).not.toBeNull();
    await expect(collection.insertOne({
      _id: 'recipe-4',
      cuisine: 'Italian',
      rating: 3,
      state: 'active',
    })).resolves.toMatchObject({ insertedId: 'recipe-4' });
  });
});
