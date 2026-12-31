import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import type { WithId } from '../../../../src/types';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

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

  it('scans negated $ne while preserving existing equality index fast paths', async () => {
    const s3sim = new S3BucketSimulator();
    const indexed = client.db('s3').collection<{ code?: unknown; group?: string }>('not-lookup');
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'number', code: 7, group: 'a' },
      { _id: 'string', code: '7', group: 'a' },
      { _id: 'other', code: 8, group: 'a' },
      { _id: 'missing', group: 'a' },
      { _id: 'array', code: [7], group: 'a' },
    ]) await indexed.insertOne(doc);
    await indexed.createIndex({ code: 1 });
    s3sim.clearLogs();

    const baseline = await indexed.find({ code: { $eq: 7 } }, { explain: 'executionStats' });
    expect(baseline.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(3);
    expect(s3sim.getLogs().filter(log => log.command === 'headObject' && log.key.includes('/indices/code_1/'))).toHaveLength(1);

    s3sim.clearLogs();
    expect(await indexed.countDocuments({ code: { $eq: 7 } })).toBe(2);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(3);

    s3sim.clearLogs();
    const explain = await indexed.find(
      { code: { $not: { $ne: 7 } } },
      { explain: 'executionStats' },
    );
    expect(explain.result?.map(doc => doc._id).sort()).toEqual(['array', 'number']);
    expect(explain.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(explain.executionStats?.documentsLoaded).toBe(5);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'code', operator: '$not', appliedAt: 'postLoad', implemented: true,
        note: 'field filtered after load',
      }),
    ]));
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);
    expect(s3sim.getLogs().filter(log => log.command === 'headObject' && log.key.includes('/indices/code_1/'))).toHaveLength(0);

    s3sim.clearLogs();
    expect(await indexed.countDocuments({ code: { $not: { $ne: 7 } } })).toBe(2);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);

    const reopened = new SengoClient().db('s3').collection<{ code?: unknown }>('not-lookup');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await reopened.listIndexes();
    s3sim.clearLogs();
    const cold = await reopened.find({ code: { $not: { $ne: 7 } } }).toArray();
    expect(cold.map(doc => doc._id).sort()).toEqual(['array', 'number']);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/indices/code_1/'))).toHaveLength(0);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);
  });

  it('preserves other predicates when a negation is eliminated', async () => {
    await collection.createIndex({ cuisine: 1 });
    const result = await collection.find({
      $and: [
        { cuisine: { $not: { $ne: 'French' } } },
        { cuisine: { $eq: 'Irish' } },
      ],
    }).toArray();
    expect(result).toEqual([]);
  });

  it('scans negated $ne with a compound index and sorted limit', async () => {
    const s3sim = new S3BucketSimulator();
    const indexed = client.db('s3').collection<{ group: string; rank: number }>('not-compound');
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'a', group: 'work', rank: 1 },
      { _id: 'b', group: 'work', rank: 3 },
      { _id: 'c', group: 'home', rank: 2 },
    ]) await indexed.insertOne(doc);
    await indexed.createIndex({ group: 1, rank: 1 });
    s3sim.clearLogs();
    const result = await indexed.find(
      { group: { $not: { $ne: 'work' } } },
      { sort: { rank: 1 }, limit: 1, explain: 'executionStats' },
    );
    expect(result.result?.map(doc => doc._id)).toEqual(['a']);
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(result.executionStats?.documentsLoaded).toBe(3);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(3);

    s3sim.clearLogs();
    const finalField = await indexed.find(
      { group: 'work', rank: { $not: { $ne: 3 } } },
      { sort: { rank: 1 }, limit: 1, explain: 'executionStats' },
    );
    expect(finalField.result?.map(doc => doc._id)).toEqual(['b']);
    expect(finalField.executionStats?.documentsLoaded).toBe(2);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(2);
  });

  it('optimizes a negated _id inequality and scans for other _id negations', async () => {
    const s3sim = new S3BucketSimulator();
    const indexed = client.db('s3').collection<Recipe>('not-id');
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await indexed.insertOne({ _id: 'a', cuisine: 'French' });
    await indexed.insertOne({ _id: 'b', cuisine: 'Greek' });

    s3sim.clearLogs();
    const exact = await indexed.find({ _id: { $not: { $ne: 'a' } } }, { explain: 'executionStats' });
    expect(exact.result?.map(doc => doc._id)).toEqual(['a']);
    expect(exact.executionStats?.stage).toBe('ID_LOOKUP');
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(1);

    const rest = await indexed.find({ _id: { $not: { $eq: 'a' } } }).toArray();
    expect(rest.map(doc => doc._id)).toEqual(['b']);
    const conflicting = await indexed.find({ _id: { $not: { $ne: 'a' }, $eq: 'b' } }).toArray();
    expect(conflicting).toEqual([]);
  });

  it('does not narrow negations that can match missing or omitted index values', async () => {
    const s3sim = new S3BucketSimulator();
    const indexed = client.db('s3').collection<{ code?: unknown }>('not-missing');
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'missing' },
      { _id: 'empty', code: '' },
      { _id: 'null-first', code: [null, 'x'] },
      { _id: 'x', code: 'x' },
    ]) await indexed.insertOne(doc);
    await indexed.createIndex({ code: 1 });

    const missing = await indexed.find({ code: { $not: { $gt: 1 } } }).toArray();
    expect(missing.map(doc => doc._id)).toContain('missing');
    const empty = await indexed.find({ code: { $not: { $ne: '' } } }).toArray();
    expect(empty.map(doc => doc._id)).toEqual(['empty']);
    const notNull = await indexed.find({ code: { $not: { $ne: null } } }).toArray();
    expect(notNull.map(doc => doc._id).sort()).toEqual(['missing', 'null-first']);
    const inArray = await indexed.find({ code: { $not: { $nin: ['x'] } } }).toArray();
    expect(inArray.map(doc => doc._id).sort()).toEqual(['null-first', 'x']);
  });

  it('keeps dotted-array negations and multi-operator negations correct', async () => {
    const indexed = client.db('memory').collection<{ steps?: Array<{ score?: number }> }>('not-paths');
    await indexed.insertOne({ _id: 'same', steps: [{ score: 2 }, { score: 2 }] });
    await indexed.insertOne({ _id: 'different', steps: [{ score: 2 }, { score: 4 }] });
    await indexed.insertOne({ _id: 'partial', steps: [{ score: 2 }, {}] });
    await indexed.createIndex({ 'steps.score': 1 });
    const result = await indexed.find({ 'steps.score': { $not: { $ne: 2 } } }).toArray();
    expect(result.map(doc => doc._id).sort()).toEqual(['different', 'partial', 'same']);

    const multi = await collection.find({ rating: { $not: { $ne: 3, $gt: 1 } } }).toArray();
    expect(multi.map(doc => doc._id).sort()).toEqual(['salad', 'soup']);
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
