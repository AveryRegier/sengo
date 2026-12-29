import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  cuisine?: string;
  servings?: number;
  notes?: string;
  rating?: number;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('recipe_replacements');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.replaceOne (${backend})`, () => {
    it('replaces only one match, preserves _id, and removes omitted fields', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'recipe-1', cuisine: 'Italian', servings: 2, notes: 'remove me' },
        { _id: 'recipe-2', cuisine: 'Italian', servings: 4 },
      ]);

      const result = await collection.replaceOne(
        { cuisine: 'Italian' },
        { cuisine: 'Mediterranean', servings: 6 },
      );

      expect(result).toEqual({
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
        upsertedCount: 0,
        upsertedId: null,
      });
      const replaced = await collection.find({ cuisine: 'Mediterranean' }).toArray();
      expect(replaced).toHaveLength(1);
      expect(replaced[0]).toEqual({
        _id: replaced[0]._id,
        cuisine: 'Mediterranean',
        servings: 6,
      });
      expect(await collection.find({ cuisine: 'Italian' }).toArray()).toHaveLength(1);

      const unchangedShape = await collection.replaceOne(
        { _id: replaced[0]._id },
        { cuisine: 'Mediterranean', servings: 6 },
      );
      expect(unchangedShape).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
    });

    it('returns zero counts when no document matches and upsert is disabled', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'recipe-1', cuisine: 'Italian' });

      const result = await collection.replaceOne(
        { cuisine: 'French' },
        { cuisine: 'French', servings: 3 },
      );

      expect(result).toEqual({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedCount: 0,
        upsertedId: null,
      });
      expect(await collection.countDocuments({})).toBe(1);
    });

    it('upserts replacement contents with an inherited or generated _id', async () => {
      const { collection } = collectionFor(backend);

      const generated = await collection.replaceOne(
        { cuisine: 'French', rating: { $gte: 4 } },
        { cuisine: 'French', servings: 3 },
        { upsert: true },
      );
      expect(generated).toMatchObject({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedCount: 1,
      });
      expect(generated.upsertedId).not.toBeNull();
      expect(await collection.findOne({ _id: generated.upsertedId })).toEqual({
        _id: generated.upsertedId,
        cuisine: 'French',
        servings: 3,
      });

      const explicit = await collection.replaceOne(
        { _id: 'recipe-2', cuisine: 'Indian' },
        { cuisine: 'Indian', servings: 2 },
        { upsert: true },
      );
      expect(explicit).toMatchObject({ upsertedCount: 1, upsertedId: 'recipe-2' });
      expect(await collection.findOne({ _id: 'recipe-2' })).toEqual({
        _id: 'recipe-2',
        cuisine: 'Indian',
        servings: 2,
      });
    });

    it('rejects update operators and changes to the immutable _id without writing', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'recipe-1', cuisine: 'Italian', servings: 2 });

      await expect(collection.replaceOne(
        { _id: 'recipe-1' },
        { $set: { cuisine: 'French' } },
      )).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
      await expect(collection.replaceOne(
        { _id: 'recipe-1' },
        { _id: 'recipe-other', cuisine: 'French' },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 66 });
      await expect(collection.replaceOne(
        { _id: 'recipe-missing' },
        { _id: 'recipe-other', cuisine: 'French' },
        { upsert: true },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 66 });

      expect(await collection.findOne({ _id: 'recipe-1' })).toEqual({
        _id: 'recipe-1',
        cuisine: 'Italian',
        servings: 2,
      });
      expect(await collection.findOne({ _id: 'recipe-other' })).toBeNull();
    });
  });
}

describe('SengoCollection.replaceOne S3 index integration', () => {
  it('maintains single and compound indexes with minimal document reads', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ cuisine: 1 }, { unique: true });
    await collection.createIndex({ cuisine: 1, rating: 1 });
    await collection.insertOne({
      _id: 'recipe-1',
      cuisine: 'Italian',
      servings: 2,
      rating: 3,
      notes: 'old field',
    });
    simulator.clearLogs();

    const explain = await collection.replaceOne(
      { _id: 'recipe-1' },
      { cuisine: 'Japanese', servings: 1, rating: 5 },
      { explain: 'executionStats' },
    );

    expect(explain).toMatchObject({
      result: { matchedCount: 1, modifiedCount: 1 },
      writeStats: { documentWrites: 1, indexEntryUpdatesCount: 4 },
    });
    const operationLogs = simulator.getLogs();
    expect(operationLogs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
    expect(operationLogs.filter(log =>
      log.command === 'putObject' && log.key.includes('/indices/'),
    )).toHaveLength(4);

    expect(await collection.find({ cuisine: 'Italian' }).toArray()).toHaveLength(0);
    expect(await collection.find({ cuisine: 'Japanese', rating: 5 }).toArray()).toEqual([{
      _id: 'recipe-1',
      cuisine: 'Japanese',
      servings: 1,
      rating: 5,
    }]);

    await collection.insertOne({
      _id: 'recipe-2',
      cuisine: 'Italian',
      servings: 2,
      rating: 4,
    });
    await expect(collection.replaceOne(
      { _id: 'recipe-2' },
      { cuisine: 'Japanese', servings: 2, rating: 5 },
    )).rejects.toMatchObject({ name: 'DuplicateKeyError', code: 11000 });
    expect(await collection.findOne({ _id: 'recipe-2' })).toEqual({
      _id: 'recipe-2',
      cuisine: 'Italian',
      servings: 2,
      rating: 4,
    });
  });
});
