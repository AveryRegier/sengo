import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Batch = {
  _id: string;
  category: string;
  rank: number;
  weights?: number[] | null;
};

describe('$map query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Batch>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Batch>('map-batches');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 3, weights: [2, 4, 6] },
      { _id: 'b', category: 'sample', rank: 2, weights: [1, 3] },
      { _id: 'c', category: 'sample', rank: 4, weights: [] },
      { _id: 'd', category: 'sample', rank: 1, weights: null },
      { _id: 'e', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('maps each array element with named and default variables', async () => {
    const named = await collection.find({
      $expr: {
        $eq: [
          {
            $map: {
              input: '$weights',
              as: 'weight',
              in: { $multiply: ['$$weight', 3] },
            },
          },
          [6, 12, 18],
        ],
      },
    }).toArray();
    const defaultVariable = await collection.find({
      $expr: {
        $eq: [
          {
            $map: {
              input: '$weights',
              in: { $add: ['$$this', 1] },
            },
          },
          [3, 5, 7],
        ],
      },
    }).toArray();

    expect(named.map(batch => batch._id)).toEqual(['a']);
    expect(defaultVariable.map(batch => batch._id)).toEqual(['a']);
  });

  it('handles empty, null, and missing input arrays', async () => {
    const empty = await collection.find({
      $expr: {
        $eq: [
          { $map: { input: '$weights', in: '$$this' } },
          [],
        ],
      },
    }).toArray();
    const nullOrMissing = await collection.find({
      $expr: {
        $eq: [
          { $map: { input: '$weights', in: '$$this' } },
          null,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(empty.map(batch => batch._id)).toEqual(['c']);
    expect(nullOrMissing.map(batch => batch._id)).toEqual(['d', 'e']);
  });

  it.each([
    [
      'a non-array input',
      { $map: { input: 7, in: '$$this' } },
      16883,
      'input to $map must be an array',
    ],
    [
      'a missing input',
      { $map: { in: '$$this' } },
      16880,
      "Missing 'input' parameter",
    ],
    [
      'a missing in expression',
      { $map: { input: '$weights' } },
      16882,
      "Missing 'in' parameter",
    ],
    [
      'an unknown argument',
      { $map: { input: '$weights', in: '$$this', other: true } },
      16879,
      'Unrecognized parameter',
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around mapping', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          {
            $map: {
              input: '$weights',
              as: 'weight',
              in: { $add: ['$$weight', 1] },
            },
          },
          [],
        ],
      },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(batch => batch._id)).toEqual(['c']);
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
