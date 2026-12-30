import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Token = {
  _id: string;
  category: string;
  rank: number;
};

describe('$createObjectId query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Token>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Token>('create-object-id-tokens');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 3 },
      { _id: 'b', category: 'sample', rank: 2 },
      { _id: 'c', category: 'sample', rank: 1 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('creates ObjectId values with 24-character string forms', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $strLenCP: { $toString: { $createObjectId: {} } } },
          24,
        ],
      },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(found.map(token => token._id)).toEqual(['a', 'b', 'c']);
  });

  it('creates a fresh value for every evaluation', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $createObjectId: {} },
          { $createObjectId: {} },
        ],
      },
    } as any).toArray();

    expect(found).toEqual([]);
  });

  it.each([
    ['a scalar', { $createObjectId: 7 }],
    ['a nonempty object', { $createObjectId: { value: 1 } }],
  ] as const)('rejects %s argument', async (_label, expression) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 9,
      message: expect.stringContaining(
        '$createObjectId only accepts the empty object as argument',
      ),
    });
  });

  it('preserves indexed sort and limit performance around identifier creation', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $strLenCP: { $toString: { $createObjectId: {} } } },
          24,
        ],
      },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(token => token._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
