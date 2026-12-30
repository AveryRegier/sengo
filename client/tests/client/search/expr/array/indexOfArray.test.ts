import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Crate = {
  _id: string;
  category: string;
  rank: number;
  items?: unknown[] | null;
};

describe('$indexOfArray query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Crate>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Crate>('index-of-array-crates');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'c1',
        category: 'sample',
        rank: 4,
        items: ['a', 'b', 'b', 'c', 'b'],
      },
      {
        _id: 'c2',
        category: 'sample',
        rank: 3,
        items: [
          { name: 'small', price: 10 },
          { name: 'middle', price: 20 },
        ],
      },
      { _id: 'c3', category: 'sample', rank: 2, items: [null, null] },
      { _id: 'c4', category: 'sample', rank: 1, items: null },
      { _id: 'c5', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('finds scalar, object, and array values deeply', async () => {
    const scalar = await collection.find({
      $expr: { $eq: [{ $indexOfArray: ['$items', 'b', 2] }, 2] },
    }).toArray();
    const object = await collection.find({
      $expr: {
        $eq: [
          {
            $indexOfArray: [
              '$items',
              { name: 'middle', price: 20 },
            ],
          },
          1,
        ],
      },
    }).toArray();
    const nested = await collection.find({
      $expr: { $eq: [{ $indexOfArray: [['a', 'abc', 'de', ['de']], ['de']] }, 3] },
    }, { sort: { _id: 1 } }).toArray();

    expect(scalar.map(crate => crate._id)).toEqual(['c1']);
    expect(object.map(crate => crate._id)).toEqual(['c2']);
    expect(nested.map(crate => crate._id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
  });

  it('honors exclusive end bounds and returns minus one for misses', async () => {
    const bounded = await collection.find({
      $expr: {
        $eq: [
          { $indexOfArray: [['a', 'b', 'c', 'd'], 'c', 1, 2] },
          -1,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    const absent = await collection.find({
      $expr: { $eq: [{ $indexOfArray: ['$items', 'missing'] }, -1] },
    }, { sort: { _id: 1 } }).toArray();
    const reversedRange = await collection.find({
      $expr: { $eq: [{ $indexOfArray: ['$items', 'b', 3, 1] }, -1] },
    }).toArray();

    expect(bounded.map(crate => crate._id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    expect(absent.map(crate => crate._id)).toEqual(['c1', 'c2', 'c3']);
    expect(reversedRange.map(crate => crate._id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('returns zero for null values and null for null or missing arrays', async () => {
    const nullValue = await collection.find({
      $expr: { $eq: [{ $indexOfArray: ['$items', null] }, 0] },
    }).toArray();
    const nullArray = await collection.find({
      $expr: { $eq: [{ $indexOfArray: ['$items', 'a'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullValue.map(crate => crate._id)).toEqual(['c3']);
    expect(nullArray.map(crate => crate._id)).toEqual(['c4', 'c5']);
  });

  it.each([
    [
      'a non-array input',
      { $indexOfArray: [7, 2] },
      40090,
      'requires an array as a first argument',
    ],
    [
      'a negative start',
      { $indexOfArray: ['$items', 'a', -1] },
      9711601,
      'requires a nonnegative starting index',
    ],
    [
      'a fractional end',
      { $indexOfArray: ['$items', 'a', 0, 1.5] },
      9711600,
      'requires an integral ending index',
    ],
    [
      'an incorrect argument count',
      { $indexOfArray: ['$items'] },
      28667,
      'takes at least 2 arguments, and at most 4',
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around searching', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: [{ $indexOfArray: ['$items', 'b'] }, 1] },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(crate => crate._id)).toEqual(['c1']);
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
