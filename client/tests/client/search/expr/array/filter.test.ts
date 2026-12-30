import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Offer = {
  name: string;
  price: number;
};

type Batch = {
  _id: string;
  category: string;
  rank: number;
  values?: number[] | null;
  offers?: Offer[] | null;
};

describe('$filter query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Batch>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Batch>('filter-batches');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'a',
        category: 'sample',
        rank: 3,
        values: [2, 4, 6],
        offers: [
          { name: 'small', price: 10 },
          { name: 'large', price: 30 },
          { name: 'middle', price: 20 },
        ],
      },
      { _id: 'b', category: 'sample', rank: 2, values: [1, 3] },
      { _id: 'c', category: 'sample', rank: 4, values: [] },
      { _id: 'd', category: 'sample', rank: 1, values: null },
      { _id: 'e', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('filters nested values in input order with a named variable', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $filter: {
              input: '$offers',
              as: 'offer',
              cond: { $gte: ['$$offer.price', 20] },
            },
          },
          [
            { name: 'large', price: 30 },
            { name: 'middle', price: 20 },
          ],
        ],
      },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['a']);
  });

  it('supports default variables, expression limits, and null limits', async () => {
    const defaultVariable = await collection.find({
      $expr: {
        $eq: [
          {
            $filter: {
              input: '$values',
              cond: { $gte: ['$$this', 4] },
            },
          },
          [4, 6],
        ],
      },
    }).toArray();
    const expressionLimit = await collection.find({
      $expr: {
        $eq: [
          {
            $filter: {
              input: '$values',
              cond: { $gte: ['$$this', 2] },
              limit: { $add: [1, 1] },
            },
          },
          [2, 4],
        ],
      },
    }).toArray();
    const nullLimit = await collection.find({
      $expr: {
        $eq: [
          {
            $filter: {
              input: '$values',
              cond: { $gte: ['$$this', 2] },
              limit: null,
            },
          },
          [2, 4, 6],
        ],
      },
    }).toArray();

    expect(defaultVariable.map(batch => batch._id)).toEqual(['a']);
    expect(expressionLimit.map(batch => batch._id)).toEqual(['a']);
    expect(nullLimit.map(batch => batch._id)).toEqual(['a']);
  });

  it('handles empty, null, and missing input arrays', async () => {
    const empty = await collection.find({
      $expr: {
        $eq: [
          { $filter: { input: '$values', cond: true } },
          [],
        ],
      },
    }).toArray();
    const nullOrMissing = await collection.find({
      $expr: {
        $eq: [
          { $filter: { input: '$values', cond: true } },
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
      { $filter: { input: 7, cond: true } },
      28651,
      'input to $filter must be an array',
    ],
    [
      'a zero limit',
      { $filter: { input: '$values', cond: true, limit: 0 } },
      327392,
      'limit must be greater than 0',
    ],
    [
      'a fractional limit',
      { $filter: { input: '$values', cond: true, limit: 1.5 } },
      327391,
      'limit must be represented as a 32-bit integral value',
    ],
    [
      'a missing input',
      { $filter: { cond: true } },
      28648,
      "Missing 'input' parameter",
    ],
    [
      'a missing condition',
      { $filter: { input: '$values' } },
      28650,
      "Missing 'cond' parameter",
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around filtering', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          {
            $filter: {
              input: '$values',
              cond: { $gte: ['$$this', 4] },
            },
          },
          [4, 6],
        ],
      },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(batch => batch._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(2);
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
    )).toHaveLength(2);
  });
});
