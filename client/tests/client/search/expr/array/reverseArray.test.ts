import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Stack = {
  _id: string;
  category: string;
  rank: number;
  items?: unknown[] | null;
};

describe('$reverseArray query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Stack>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Stack>('reverse-array-stacks');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 's1', category: 'sample', rank: 4, items: [2, 4, 6, 8] },
      { _id: 's2', category: 'sample', rank: 3, items: [[1, 2], [3, 4]] },
      { _id: 's3', category: 'sample', rank: 2, items: [] },
      { _id: 's4', category: 'sample', rank: 1, items: null },
      { _id: 's5', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('reverses only the top-level array elements', async () => {
    const scalars = await collection.find({
      $expr: { $eq: [{ $reverseArray: '$items' }, [8, 6, 4, 2]] },
    }).toArray();
    const nested = await collection.find({
      $expr: {
        $eq: [
          { $reverseArray: '$items' },
          [[3, 4], [1, 2]],
        ],
      },
    }).toArray();
    const expression = await collection.find({
      $expr: {
        $eq: [
          { $reverseArray: { $slice: ['$items', 1, 2] } },
          [6, 4],
        ],
      },
    }).toArray();

    expect(scalars.map(stack => stack._id)).toEqual(['s1']);
    expect(nested.map(stack => stack._id)).toEqual(['s2']);
    expect(expression.map(stack => stack._id)).toEqual(['s1']);
  });

  it('returns empty arrays and null for empty, null, or missing values', async () => {
    const empty = await collection.find({
      $expr: { $eq: [{ $reverseArray: '$items' }, []] },
    }).toArray();
    const nullOrMissing = await collection.find({
      $expr: { $eq: [{ $reverseArray: '$items' }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(empty.map(stack => stack._id)).toEqual(['s3']);
    expect(nullOrMissing.map(stack => stack._id)).toEqual(['s4', 's5']);
  });

  it('rejects a non-array operand', async () => {
    const operation = collection.find({
      $expr: { $reverseArray: 7 },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 34435,
      message: expect.stringContaining('must be an array, but was of type: int'),
    });
  });

  it('preserves indexed sort and limit performance around reversal', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: [{ $reverseArray: '$items' }, [8, 6, 4, 2]] },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(stack => stack._id)).toEqual(['s1']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: '$expr',
        operator: '$expr',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
