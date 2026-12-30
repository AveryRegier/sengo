import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Route = {
  _id: string;
  category: string;
  rank: number;
  stops?: number[] | null;
};

describe('$slice query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Route>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Route>('slice-routes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'r1', category: 'sample', rank: 4, stops: [2, 4, 6, 8] },
      { _id: 'r2', category: 'sample', rank: 3, stops: [1, 3, 5] },
      { _id: 'r3', category: 'sample', rank: 2, stops: [] },
      { _id: 'r4', category: 'sample', rank: 1, stops: null },
      { _id: 'r5', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('slices from either edge and accepts expression counts', async () => {
    const first = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', 2] }, [2, 4]] },
    }).toArray();
    const last = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', -2] }, [6, 8]] },
    }).toArray();
    const expression = await collection.find({
      $expr: {
        $eq: [
          { $slice: ['$stops', { $add: [1, 1] }] },
          [2, 4],
        ],
      },
    }).toArray();

    expect(first.map(route => route._id)).toEqual(['r1']);
    expect(last.map(route => route._id)).toEqual(['r1']);
    expect(expression.map(route => route._id)).toEqual(['r1']);
  });

  it('supports positions and clamps positions before the array', async () => {
    const positioned = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', 1, 2] }, [4, 6]] },
    }).toArray();
    const pastEnd = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', 20, 2] }, []] },
    }, { sort: { _id: 1 } }).toArray();
    const pastStart = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', -20, 2] }, [2, 4]] },
    }).toArray();

    expect(positioned.map(route => route._id)).toEqual(['r1']);
    expect(pastEnd.map(route => route._id)).toEqual(['r3']);
    expect(pastStart.map(route => route._id)).toEqual(['r1']);
  });

  it('returns null for null or missing inputs and counts', async () => {
    const nullOrMissing = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', 2] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const nullCount = await collection.find({
      $expr: { $eq: [{ $slice: ['$stops', null] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullOrMissing.map(route => route._id)).toEqual(['r4', 'r5']);
    expect(nullCount.map(route => route._id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
  });

  it.each([
    [
      'a non-array input',
      { $slice: [7, 2] },
      28724,
      'First argument to $slice must be an array',
    ],
    [
      'a fractional count',
      { $slice: ['$stops', 1.5] },
      28726,
      "can't be represented as a 32-bit integer",
    ],
    [
      'a nonpositive positioned count',
      { $slice: ['$stops', 1, 0] },
      28729,
      'Third argument to $slice must be positive',
    ],
    [
      'an incorrect argument count',
      { $slice: ['$stops'] },
      28667,
      'takes at least 2 arguments, and at most 3',
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around slicing', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: [{ $slice: ['$stops', 1, 2] }, [4, 6]] },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(route => route._id)).toEqual(['r1']);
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
