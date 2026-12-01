import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../src/client/client';
import type { SengoCollection } from '../../src/client/collection';
import type { WithId } from '../../src/types';
import { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

type Recipe = {
  cuisine?: string;
  rating?: number;
};

describe('$not query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('memory').collection<Recipe>('recipes');
    await collection.insertOne({ _id: 'miso', cuisine: 'Japanese', rating: 5 });
    await collection.insertOne({ _id: 'soup', cuisine: 'French', rating: 3 });
    await collection.insertOne({ _id: 'stew', cuisine: 'Irish', rating: 2 });
    await collection.insertOne({ _id: 'salad', cuisine: 'Greek' });
  });

  it('inverts an operator expression and includes documents with a missing field', async () => {
    const recipes = await collection.find({ rating: { $not: { $gt: 3 } } }).toArray();

    expect(recipes.map(recipe => recipe._id).sort()).toEqual(['salad', 'soup', 'stew']);
  });

  it('inverts compound conditions inside the operator expression', async () => {
    const recipes = await collection.find({
      cuisine: { $not: { $in: ['French', 'Greek'] } },
    }).toArray();

    expect(recipes.map(recipe => recipe._id).sort()).toEqual(['miso', 'stew']);
  });

  it('rejects a value without an operator expression', async () => {
    await expect(collection.find({ rating: { $not: 3 } }).toArray()).rejects.toThrow('$not');
  });

  it('reports the operator as post-load and retains documents omitted by an index', async () => {
    const s3sim = new S3BucketSimulator();
    const s3Client = { send: (command: any) => s3sim.handleCommand(command) };
    const s3Collection = client.db('s3').collection<Recipe>('recipes');
    (s3Collection.store as any).s3 = s3Client;

    const recipes: WithId<Recipe>[] = [
      { _id: 'miso', cuisine: 'Japanese', rating: 5 },
      { _id: 'soup', cuisine: 'French', rating: 3 },
      { _id: 'fish', cuisine: 'French', rating: 5 },
      { _id: 'stew', cuisine: 'Irish', rating: 2 },
      { _id: 'salad', cuisine: 'Greek' },
    ];
    for (const recipe of recipes) {
      await s3Collection.insertOne(recipe);
    }
    await s3Collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const found = await s3Collection.find({ rating: { $not: { $gt: 3 } } }).toArray();
    s3sim.clearLogs();
    const result = await s3Collection.find(
      { rating: { $not: { $gt: 3 } } },
      { explain: 'executionStats' },
    ) as any;

    expect(found.map(recipe => recipe._id).sort())
      .toEqual(['salad', 'soup', 'stew']);
    expect(result.result.map((recipe: Recipe & { _id: string }) => recipe._id).sort())
      .toEqual(['salad', 'soup', 'stew']);
    expect(result.executionStats.stage).toBe('COLLECTION_SCAN');
    expect(result.executionStats.documentsLoaded).toBe(5);
    expect(result.executionStats.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'rating',
        operator: '$not',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);

    s3sim.clearLogs();
    const indexedResult = await s3Collection.find(
      { cuisine: 'French', rating: { $not: { $gt: 3 } } },
      { explain: 'executionStats' },
    ) as any;

    expect(indexedResult.result.map((recipe: Recipe & { _id: string }) => recipe._id)).toEqual(['soup']);
    expect(indexedResult.executionStats.stage).toBe('INDEX_LOOKUP');
    expect(indexedResult.executionStats.documentsLoaded).toBe(2);
    expect(indexedResult.executionStats.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'rating',
        operator: '$not',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(2);
  });
});
