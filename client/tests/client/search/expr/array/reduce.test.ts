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
};

describe('$reduce query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Batch>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Batch>('reduce-batches');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 3, values: [2, 4, 6] },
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

  it('reduces elements in left-to-right order with scalar and object values', async () => {
    const scalar = await collection.find({
      $expr: {
        $eq: [
          {
            $reduce: {
              input: '$values',
              initialValue: 10,
              in: { $add: ['$$value', '$$this'] },
            },
          },
          22,
        ],
      },
    }).toArray();
    const object = await collection.find({
      $expr: {
        $eq: [
          {
            $reduce: {
              input: '$values',
              initialValue: { total: 0, product: 1 },
              in: {
                total: { $add: ['$$value.total', '$$this'] },
                product: { $multiply: ['$$value.product', '$$this'] },
              },
            },
          },
          { total: 12, product: 48 },
        ],
      },
    }).toArray();

    expect(scalar.map(batch => batch._id)).toEqual(['a']);
    expect(object.map(batch => batch._id)).toEqual(['a']);
  });

  it('returns the initial value for empty arrays and null for null or missing input', async () => {
    const empty = await collection.find({
      $expr: {
        $eq: [
          {
            $reduce: {
              input: '$values',
              initialValue: { count: 0 },
              in: '$$value',
            },
          },
          { count: 0 },
        ],
      },
    }).toArray();
    const nullOrMissing = await collection.find({
      $expr: {
        $eq: [
          {
            $reduce: {
              input: '$values',
              initialValue: 9,
              in: '$$value',
            },
          },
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
      { $reduce: { input: 7, initialValue: 0, in: '$$value' } },
      40080,
      "requires that 'input' be an array",
    ],
    [
      'a missing input',
      { $reduce: { initialValue: 0, in: '$$value' } },
      40077,
      "requires 'input' to be specified",
    ],
    [
      'a missing initial value',
      { $reduce: { input: '$values', in: '$$value' } },
      40078,
      "requires 'initialValue' to be specified",
    ],
    [
      'a missing in expression',
      { $reduce: { input: '$values', initialValue: 0 } },
      40079,
      "requires 'in' to be specified",
    ],
    [
      'an unknown argument',
      {
        $reduce: {
          input: '$values',
          initialValue: 0,
          in: '$$value',
          other: true,
        },
      },
      40076,
      'found an unknown argument: other',
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around reduction', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          {
            $reduce: {
              input: '$values',
              initialValue: 0,
              in: { $add: ['$$value', '$$this'] },
            },
          },
          0,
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
