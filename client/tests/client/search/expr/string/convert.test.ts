import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Reading = {
  _id: string;
  category: string;
  rank: number;
  measurement?: string;
  invalidMeasurement?: string;
  targetType?: string;
  nullable?: null;
};

describe('$convert query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Reading>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Reading>('convert-readings');
    s3sim.attach(collection);

    await collection.insertMany([
      {
        _id: 'a',
        category: 'sample',
        rank: 4,
        measurement: '42',
        invalidMeasurement: 'not-a-number',
        targetType: 'int',
        nullable: null,
      },
      {
        _id: 'b',
        category: 'sample',
        rank: 3,
        measurement: '7',
        invalidMeasurement: 'bad',
        targetType: 'int',
      },
      { _id: 'c', category: 'sample', rank: 2 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('converts values using string and numeric type identifiers', async () => {
    const stringTarget = await collection.find({
      _id: 'a',
      $expr: {
        $eq: [
          { $convert: { input: '$measurement', to: '$targetType' } },
          42,
        ],
      },
    } as any).toArray();
    const numericTarget = await collection.find({
      _id: 'b',
      $expr: {
        $eq: [{ $convert: { input: '$measurement', to: 16 } }, 7],
      },
    } as any).toArray();

    expect(stringTarget.map(reading => reading._id)).toEqual(['a']);
    expect(numericTarget.map(reading => reading._id)).toEqual(['b']);
  });

  it('uses onError and onNull expressions independently', async () => {
    const conversionErrors = await collection.find({
      $expr: {
        $eq: [
          {
            $convert: {
              input: '$invalidMeasurement',
              to: 'int',
              onError: -1,
            },
          },
          -1,
        ],
      },
    } as any, { sort: { _id: 1 } }).toArray();
    const nullValues = await collection.find({
      $expr: {
        $eq: [
          {
            $convert: {
              input: '$nullable',
              to: 'int',
              onNull: -2,
            },
          },
          -2,
        ],
      },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(conversionErrors.map(reading => reading._id)).toEqual(['a', 'b']);
    expect(nullValues.map(reading => reading._id)).toEqual(['a', 'b', 'c']);
  });

  it('converts booleans to integer types', async () => {
    const projected = await collection.find({ _id: 'a' }, {
      projection: {
        _id: 0,
        trueAsInt: { $convert: { input: true, to: 'int' } },
        falseAsLong: { $convert: { input: false, to: 'long' } },
      },
    } as any).toArray();

    expect(projected).toEqual([{ trueAsInt: 1, falseAsLong: 0 }]);
  });

  it.each([
    ['int', '0x10'], ['int', '1.5'], ['int', '1e2'],
    ['long', '0x10'], ['long', '1.5'], ['long', '1e2'],
    ['double', ''], ['double', ' '], ['double', '0x10'],
  ])('uses onError for invalid %s string %j', async (to, input) => {
    const projected = await collection.find({ _id: 'a' }, {
      projection: {
        _id: 0,
        result: { $convert: { input, to, onError: 'invalid' } },
      },
    }).toArray();

    expect(projected).toEqual([{ result: 'invalid' }]);
  });

  it('converts scientific notation to double', async () => {
    const projected = await collection.find({ _id: 'a' }, {
      projection: {
        _id: 0,
        result: { $convert: { input: '1e2', to: 'double', onError: 'invalid' } },
      },
    }).toArray();

    expect(projected).toEqual([{ result: 100 }]);
  });

  it.each([
    [
      'an invalid conversion without onError',
      { $convert: { input: '$invalidMeasurement', to: 'int' } },
      241,
      'Failed to parse number',
    ],
    [
      'a missing target type',
      { $convert: { input: '$measurement' } },
      9,
      "Missing 'to' parameter to $convert",
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({
      _id: 'a',
      $expr: expression,
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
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
          { $convert: { input: '$measurement', to: 'int' } },
          42,
        ],
      },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(reading => reading._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getDocumentGets()).toHaveLength(1);
  });
});
