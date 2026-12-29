import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Batch = {
  section: string;
  rank: number;
  quantity?: unknown;
};

describe('$mod query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Batch>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Batch>('mod-batches');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'array', section: 'work', rank: 6, quantity: [12, 5] },
      { _id: 'decimal', section: 'work', rank: 5, quantity: 5.5 },
      { _id: 'five', section: 'work', rank: 2, quantity: 5 },
      { _id: 'missing', section: 'work', rank: 9 },
      { _id: 'negative', section: 'work', rank: 4, quantity: -5 },
      { _id: 'null', section: 'work', rank: 8, quantity: null },
      { _id: 'other', section: 'personal', rank: 1, quantity: 8 },
      { _id: 'text', section: 'work', rank: 7, quantity: '5' },
      { _id: 'twelve', section: 'work', rank: 3, quantity: 12 },
      { _id: 'zero', section: 'work', rank: 1, quantity: 0 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('matches integer, decimal, negative, and array values', async () => {
    const divisible = await collection.find(
      { quantity: { $mod: [4, 0] } },
      { sort: { _id: 1 } },
    ).toArray();
    const remainder = await collection.find(
      { quantity: { $mod: [4, 1] } },
      { sort: { _id: 1 } },
    ).toArray();
    const negative = await collection.find(
      { quantity: { $mod: [4, -1] } },
      { sort: { _id: 1 } },
    ).toArray();

    expect(divisible.map(batch => batch._id)).toEqual(['array', 'other', 'twelve', 'zero']);
    expect(remainder.map(batch => batch._id)).toEqual(['array', 'decimal', 'five']);
    expect(negative.map(batch => batch._id)).toEqual(['negative']);
  });

  it('rounds decimal operands toward zero and ignores non-numeric values', async () => {
    const decimalOperands = await collection.find(
      { quantity: { $mod: [4.9, 0.9] } },
      { sort: { _id: 1 } },
    ).toArray();
    const noMatch = await collection.find({ quantity: { $mod: [11, 7] } }).toArray();

    expect(decimalOperands.map(batch => batch._id)).toEqual([
      'array',
      'other',
      'twelve',
      'zero',
    ]);
    expect(noMatch).toEqual([]);
  });

  it.each([
    ['non-array', 4, 'needs to be an array'],
    ['empty array', [], 'not enough elements'],
    ['one element', [4], 'not enough elements'],
    ['too many elements', [4, 0, 1], 'too many elements'],
    ['zero divisor', [0, 0], 'divisor cannot be 0'],
    ['non-numeric divisor', ['4', 0], 'divisor not a number'],
    ['infinite divisor', [Infinity, 0], 'divisor value is invalid'],
    ['NaN remainder', [4, NaN], 'remainder value is invalid'],
  ])('rejects an invalid %s operand', async (_label, operand, message) => {
    const empty = client.db('memory').collection<Batch>('empty-mod-batches');
    const operation = empty.find({ quantity: { $mod: operand } } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 2,
      message: expect.stringContaining(message),
    });
  });

  it('uses an indexed companion filter before post-load evaluation', async () => {
    await collection.createIndex({ section: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      {
        section: 'work',
        quantity: { $mod: [4, 1] },
      },
      {
        sort: { rank: 1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(result.result?.map(batch => batch._id)).toEqual(['five']);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.documentsLoaded).toBe(2);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'quantity',
        operator: '$mod',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });

  it('works on memory collections', async () => {
    const memory = client.db('memory').collection<Batch>('memory-mod-batches');
    await memory.insertMany([
      { _id: 'one', section: 'work', rank: 1, quantity: 1 },
      { _id: 'two', section: 'work', rank: 2, quantity: 6 },
      { _id: 'three', section: 'work', rank: 3, quantity: 8 },
    ]);

    const batches = await memory.find(
      { quantity: { $mod: [5, 1] } },
      { sort: { _id: 1 } },
    ).toArray();

    expect(batches.map(batch => batch._id)).toEqual(['one', 'two']);
  });
});
