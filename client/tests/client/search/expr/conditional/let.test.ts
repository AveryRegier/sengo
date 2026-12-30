import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Invoice = {
  _id: string;
  category: string;
  rank: number;
  subtotal: number;
  fee: number;
  multiplier: number;
};

describe('$let query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Invoice>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Invoice>('let-invoices');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 4, subtotal: 6, fee: 4, multiplier: 2 },
      { _id: 'b', category: 'sample', rank: 3, subtotal: 5, fee: 1, multiplier: 2 },
      { _id: 'c', category: 'sample', rank: 2, subtotal: 2, fee: 2, multiplier: 2 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('binds scoped variables for later expressions', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $let: {
              vars: {
                base: { $add: ['$subtotal', '$fee'] },
                factor: '$multiplier',
              },
              in: { $multiply: ['$$base', '$$factor'] },
            },
          },
          20,
        ],
      },
    } as any).toArray();

    expect(found.map(invoice => invoice._id)).toEqual(['a']);
  });

  it('supports nested scopes and restores shadowed variables', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $let: {
              vars: { amount: 10 },
              in: {
                $add: [
                  { $let: { vars: { amount: 3 }, in: '$$amount' } },
                  '$$amount',
                ],
              },
            },
          },
          13,
        ],
      },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(found.map(invoice => invoice._id)).toEqual(['a', 'b', 'c']);
  });

  it.each([
    [
      'a same-block variable reference',
      { $let: { vars: { one: 1, two: '$$one' }, in: '$$two' } },
      17276,
      'Use of undefined variable: one',
    ],
    [
      'a missing in expression',
      { $let: { vars: {} } },
      16877,
      "Missing 'in' parameter to $let",
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around scoped evaluation', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          {
            $let: {
              vars: { total: { $add: ['$subtotal', '$fee'] } },
              in: { $multiply: ['$$total', '$multiplier'] },
            },
          },
          20,
        ],
      },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(invoice => invoice._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
