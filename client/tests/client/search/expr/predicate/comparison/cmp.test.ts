import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../../src/client/client';
import type { SengoCollection } from '../../../../../../src/client/collection';
import { MongoServerError } from '../../../../../../src/errors';
import { S3BucketSimulator } from '../../../../../repository/s3/S3BucketSimulator';

type StockItem = {
  _id: string;
  category: string;
  rank: number;
  quantity?: number;
};

describe('$cmp query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<StockItem>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<StockItem>('cmp-stock');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 4, quantity: 300 },
      { _id: 'b', category: 'sample', rank: 3, quantity: 200 },
      { _id: 'c', category: 'sample', rank: 2, quantity: 250 },
      { _id: 'd', category: 'sample', rank: 1 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('returns negative one, zero, and one comparisons', async () => {
    const less = await collection.find({
      $expr: { $eq: [{ $cmp: ['$quantity', 250] }, -1] },
    } as any, { sort: { _id: 1 } }).toArray();
    const equal = await collection.find({
      $expr: { $eq: [{ $cmp: ['$quantity', 250] }, 0] },
    } as any).toArray();
    const greater = await collection.find({
      $expr: { $eq: [{ $cmp: ['$quantity', 250] }, 1] },
    } as any).toArray();

    expect(less.map(item => item._id)).toEqual(['b', 'd']);
    expect(equal.map(item => item._id)).toEqual(['c']);
    expect(greater.map(item => item._id)).toEqual(['a']);
  });

  it('uses BSON comparison order for values of different types', async () => {
    const found = await collection.find({
      $expr: { $eq: [{ $cmp: [2, '1'] }, -1] },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(found.map(item => item._id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('rejects operands with the wrong arity', async () => {
    const operation = collection.find({
      $expr: { $cmp: ['$quantity'] },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16020,
      message: expect.stringContaining(
        'Expression $cmp takes exactly 2 arguments',
      ),
    });
  });

  it('preserves indexed sort and limit performance around comparison', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: [{ $cmp: ['$quantity', 250] }, 1] },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(item => item._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
