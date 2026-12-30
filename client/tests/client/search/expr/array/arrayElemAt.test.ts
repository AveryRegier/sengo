import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Batch = {
  _id: string;
  category: string;
  rank: number;
  values?: number[] | null;
  index?: number | null;
};

describe('$arrayElemAt query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Batch>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Batch>('array-element-batches');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 3, values: [2, 4, 6], index: 3 },
      { _id: 'b', category: 'sample', rank: 2, values: [1, 3], index: 2 },
      { _id: 'c', category: 'sample', rank: 4, values: [] },
      { _id: 'd', category: 'sample', rank: 1, values: null },
      { _id: 'e', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('selects elements using positive, negative, and expression indexes', async () => {
    const positive = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', 1] }, 4] },
    }).toArray();
    const negative = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', -2] }, 4] },
    }).toArray();
    const expression = await collection.find({
      $expr: {
        $eq: [
          {
            $arrayElemAt: [
              '$values',
              { $subtract: ['$index', 1] },
            ],
          },
          6,
        ],
      },
    }).toArray();

    expect(positive.map(batch => batch._id)).toEqual(['a']);
    expect(negative.map(batch => batch._id)).toEqual(['a']);
    expect(expression.map(batch => batch._id)).toEqual(['a']);
  });

  it('returns null for null or missing arrays and null or missing indexes', async () => {
    const nullOrMissingArray = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', 0] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const nullIndex = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', null] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const missingIndex = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', '$missing'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullOrMissingArray.map(batch => batch._id)).toEqual(['d', 'e']);
    expect(nullIndex.map(batch => batch._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(missingIndex.map(batch => batch._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('does not match when an index is outside either array boundary', async () => {
    const positive = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', 8] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const negative = await collection.find({
      $expr: { $eq: [{ $arrayElemAt: ['$values', -8] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(positive.map(batch => batch._id)).toEqual(['d', 'e']);
    expect(negative.map(batch => batch._id)).toEqual(['d', 'e']);
  });

  it.each([
    [
      'a non-array first argument',
      { $arrayElemAt: [7, 0] },
      28689,
      'first argument must be an array',
    ],
    [
      'a fractional index',
      { $arrayElemAt: ['$values', 1.5] },
      28691,
      'second argument must be representable as a 32-bit integer',
    ],
    [
      'a string index',
      { $arrayElemAt: ['$values', '1'] },
      28690,
      'second argument must be a numeric value',
    ],
    [
      'an incorrect argument count',
      { $arrayElemAt: ['$values'] },
      16020,
      'Expression $arrayElemAt takes exactly 2 arguments',
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around element access', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $arrayElemAt: ['$values', 0] },
          null,
        ],
      },
    }, {
      sort: { rank: 1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(batch => batch._id)).toEqual(['d']);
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
