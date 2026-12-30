import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { applyUpdate } from '../../../src/client/write/update';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  cuisine?: string;
  ratings?: number[];
};

function createCollection() {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db('performance').collection<Recipe>('recipes');
  (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  return { collection, simulator };
}

describe('positional array update performance', () => {
  it('copies a large all-elements update array once', () => {
    const length = 1_000;
    let elementReads = 0;
    const ratings = new Proxy(
      Array.from({ length }, (_, index) => index),
      {
        get(target, property, receiver) {
          if (typeof property === 'string' && /^(0|[1-9]\d*)$/.test(property)) {
            elementReads += 1;
          }
          return Reflect.get(target, property, receiver);
        },
      },
    );

    const updated = applyUpdate(
      { ratings },
      { $set: { 'ratings.$[]': 9 } },
    );

    expect(updated.ratings).toHaveLength(length);
    expect(updated.ratings.every(value => value === 9)).toBe(true);
    expect(elementReads).toBeLessThanOrEqual(length * 4);
  });

  it('measures single membership change on a large multikey array', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ ratings: 1 });
    await collection.createIndex({ cuisine: 1 });
    await collection.insertOne({
      _id: 'recipe-1',
      cuisine: 'Italian',
      ratings: Array.from({ length: 20 }, (_, index) => index),
    });
    simulator.clearLogs();

    await collection.updateOne(
      { _id: 'recipe-1' },
      { $inc: { 'ratings.$[rating]': 1 } },
      { arrayFilters: [{ rating: 7 }] },
    );

    const logs = simulator.getLogs();
    const indexGets = logs.filter(log =>
      log.command === 'getObject' && log.key.includes('/indices/'));
    const indexPuts = logs.filter(log =>
      log.command === 'putObject' && log.key.includes('/indices/'));
    const documentGets = logs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(documentGets).toHaveLength(1);
    expect(indexGets).toHaveLength(1);
    expect(indexPuts.map(log => log.key)).toEqual([
      'recipes/indices/ratings_1/7.json',
    ]);

    expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
      ratings: expect.arrayContaining([8]),
    });
  });

  it('reports exact multikey entry writes in explain mode', async () => {
    const { collection } = createCollection();
    await collection.createIndex({ ratings: 1 });
    await collection.insertOne({
      _id: 'recipe-1',
      ratings: [3, 7, 11],
    });

    const result = await collection.updateOne(
      { _id: 'recipe-1' },
      { $inc: { 'ratings.$[rating]': 1 } },
      {
        arrayFilters: [{ rating: 7 }],
        explain: 'executionStats',
      },
    );

    expect(result.writeStats?.indexEntryUpdatesCount).toBe(2);
    expect(result.writeStats?.indexWriteDetails).toEqual([
      {
        indexName: 'ratings_1',
        filePath: 'recipes/indices/ratings_1/7.json',
        updatedEntries: 1,
      },
      {
        indexName: 'ratings_1',
        filePath: 'recipes/indices/ratings_1/8.json',
        updatedEntries: 1,
      },
    ]);
  });

  it('mutates one compound entry for a final-field membership change', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ cuisine: 1, ratings: 1 });
    await collection.insertOne({
      _id: 'recipe-1',
      cuisine: 'Italian',
      ratings: [3, 7, 11],
    });
    simulator.clearLogs();

    await collection.updateOne(
      { _id: 'recipe-1' },
      { $inc: { 'ratings.$[rating]': 1 } },
      { arrayFilters: [{ rating: 7 }] },
    );

    const indexPuts = simulator.getLogs().filter(log =>
      log.command === 'putObject' &&
      log.key.includes('/indices/cuisine_1_ratings_1/'));
    expect(indexPuts.map(log => log.key)).toEqual([
      'recipes/indices/cuisine_1_ratings_1/Italian.json',
    ]);
  });

  it('measures updateOne candidate loading among many indexed matches', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ cuisine: 1 });
    await collection.insertMany(Array.from({ length: 12 }, (_, index) => ({
      _id: `recipe-${index}`,
      cuisine: 'Italian',
      ratings: [index],
    })));
    simulator.clearLogs();

    const result = await collection.updateOne(
      { cuisine: 'Italian' },
      { $set: { 'ratings.$[]': 9 } },
    );

    const logs = simulator.getLogs();
    const documentGets = logs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
    expect(documentGets).toHaveLength(1);
  });

  it('loads only array-filter candidates for indexed updateMany', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ cuisine: 1, ratings: 1 });
    await collection.insertMany(Array.from({ length: 12 }, (_, index) => ({
      _id: `recipe-${index}`,
      cuisine: 'Italian',
      ratings: [index],
    })));
    simulator.clearLogs();

    const result = await collection.updateMany(
      { cuisine: 'Italian' },
      { $inc: { 'ratings.$[rating]': 1 } },
      { arrayFilters: [{ rating: { $gte: 10 } }] },
    );

    const documentGets = simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(result).toMatchObject({ matchedCount: 12, modifiedCount: 2 });
    expect(documentGets).toHaveLength(2);
  });

  it('loads no documents when indexed arrayFilters match no elements', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ cuisine: 1, ratings: 1 });
    await collection.insertMany(Array.from({ length: 12 }, (_, index) => ({
      _id: `recipe-${index}`,
      cuisine: 'Italian',
      ratings: [index],
    })));
    simulator.clearLogs();

    const result = await collection.updateMany(
      { cuisine: 'Italian' },
      { $set: { 'ratings.$[rating]': 99 } },
      { arrayFilters: [{ rating: { $gte: 100 } }] },
    );

    const documentGets = simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(result).toMatchObject({ matchedCount: 12, modifiedCount: 0 });
    expect(documentGets).toHaveLength(0);
  });

  it('falls back when separate indexes would add redundant entry reads', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ cuisine: 1 });
    await collection.createIndex({ ratings: 1 });
    await collection.insertMany(Array.from({ length: 12 }, (_, index) => ({
      _id: `recipe-${index}`,
      cuisine: 'Italian',
      ratings: [index],
    })));
    simulator.clearLogs();

    const result = await collection.updateMany(
      { cuisine: 'Italian' },
      { $inc: { 'ratings.$[rating]': 1 } },
      { arrayFilters: [{ rating: { $gte: 10 } }] },
    );

    const documentGets = simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(result).toMatchObject({ matchedCount: 12, modifiedCount: 2 });
    expect(documentGets).toHaveLength(12);
  });

  it('falls back to loading all outer matches without a covering array index', async () => {
    const { collection, simulator } = createCollection();
    await collection.createIndex({ cuisine: 1 });
    await collection.insertMany(Array.from({ length: 12 }, (_, index) => ({
      _id: `recipe-${index}`,
      cuisine: 'Italian',
      ratings: [index],
    })));
    simulator.clearLogs();

    const result = await collection.updateMany(
      { cuisine: 'Italian' },
      { $inc: { 'ratings.$[rating]': 1 } },
      { arrayFilters: [{ rating: { $gte: 10 } }] },
    );

    const documentGets = simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(result).toMatchObject({ matchedCount: 12, modifiedCount: 2 });
    expect(documentGets).toHaveLength(12);
  });
});
