import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Payload = {
  _id: string;
  category: string;
  rank: number;
  encoded?: string | null;
  badArray?: number[];
};

describe('$toArray query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Payload>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Payload>('to-array-payloads');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'p1',
        category: 'sample',
        rank: 4,
        encoded: '[1,2.5,{"$oid":"507f1f77bcf86cd799439011"},true]',
      },
      {
        _id: 'p2',
        category: 'sample',
        rank: 3,
        encoded: '[{"name":"tea"},3]',
        badArray: [1, 2],
      },
      { _id: 'p3', category: 'sample', rank: 2, encoded: '[]' },
      { _id: 'p4', category: 'sample', rank: 1, encoded: null },
      { _id: 'p5', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('parses JSON arrays with numbers, objects, and booleans', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $toArray: '$encoded' },
          [1, 2.5, { $oid: '507f1f77bcf86cd799439011' }, true],
        ],
      },
    }).toArray();

    expect(found.map(payload => payload._id)).toEqual(['p1']);
  });

  it('returns empty arrays and null for empty, null, or missing values', async () => {
    const empty = await collection.find({
      $expr: { $eq: [{ $toArray: '$encoded' }, []] },
    }).toArray();
    const nullOrMissing = await collection.find({
      $expr: { $eq: [{ $toArray: '$encoded' }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(empty.map(payload => payload._id)).toEqual(['p3']);
    expect(nullOrMissing.map(payload => payload._id)).toEqual(['p4', 'p5']);
  });

  it.each([
    [
      'invalid JSON',
      { $toArray: '[1,]' },
      "Input doesn't represent valid JSON",
    ],
    [
      'a non-array JSON top level',
      { $toArray: '{}' },
      "Input doesn't match expected type 'array'",
    ],
    [
      'a number',
      { $toArray: 7 },
      'Unsupported conversion from int to array',
    ],
    [
      'an array input',
      { $toArray: '$badArray' },
      'Unsupported conversion from array to array',
    ],
  ] as const)('rejects %s', async (_label, expression, message) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 241,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around conversion', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $toArray: '$encoded' },
          [1, 2.5, { $oid: '507f1f77bcf86cd799439011' }, true],
        ],
      },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(payload => payload._id)).toEqual(['p1']);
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
