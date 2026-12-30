import { Code, Decimal128, Int32, Long, ObjectId } from 'bson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Shipment = {
  _id: string;
  category: string;
  label: string;
  score: number;
  count: number;
  ratio: number;
  enabled: boolean;
  publishedAt: Date;
  trackingId: ObjectId;
  units: Long;
  unitPrice: Decimal128;
  nullable?: null;
};

describe('$toString query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Shipment>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Shipment>('to-string-shipments');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'shipment-a',
        category: 'priority',
        label: 'cedar bowl',
        score: 20,
        count: 7,
        ratio: 7.25,
        enabled: false,
        publishedAt: new Date('2026-01-02T03:04:05.006Z'),
        trackingId: new ObjectId('5ab9c3da31c2ab715d421285'),
        units: Long.fromString('1000'),
        unitPrice: Decimal128.fromString('2.500'),
        nullable: null,
      },
      {
        _id: 'shipment-b',
        category: 'priority',
        label: 'maple tray',
        score: 10,
        count: 3,
        ratio: 1.5,
        enabled: true,
        publishedAt: new Date('2026-02-03T04:05:06.007Z'),
        trackingId: new ObjectId('5ab9c3da31c2ab715d421286'),
        units: Long.fromString('25'),
        unitPrice: Decimal128.fromString('1.25'),
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('converts fields, literals, and nested expressions to strings', async () => {
    const string = await collection.find({
      $expr: { $eq: [{ $toString: '$label' }, 'cedar bowl'] },
    }).toArray();
    const boolean = await collection.find({
      $expr: { $eq: [{ $toString: '$enabled' }, 'false'] },
    }).toArray();
    const nested = await collection.find({
      $expr: {
        $eq: [
          { $toString: { $add: ['$count', 5] } },
          '12',
        ],
      },
    }).toArray();
    const literal = await collection.find({
      $expr: { $eq: [{ $toString: new Int32(2) }, '2'] },
    }, { sort: { _id: 1 } }).toArray();

    expect(string.map(item => item._id)).toEqual(['shipment-a']);
    expect(boolean.map(item => item._id)).toEqual(['shipment-a']);
    expect(nested.map(item => item._id)).toEqual(['shipment-a']);
    expect(literal.map(item => item._id)).toEqual(['shipment-a', 'shipment-b']);
  });

  it('converts numeric, date, and ObjectId values using their BSON forms', async () => {
    const double = await collection.find({
      $expr: { $eq: [{ $toString: '$ratio' }, '7.25'] },
    }).toArray();
    const long = await collection.find({
      $expr: { $eq: [{ $toString: '$units' }, '1000'] },
    }).toArray();
    const decimal = await collection.find({
      $expr: { $eq: [{ $toString: '$unitPrice' }, '2.500'] },
    }).toArray();
    const date = await collection.find({
      $expr: {
        $eq: [
          { $toString: '$publishedAt' },
          '2026-01-02T03:04:05.006Z',
        ],
      },
    }).toArray();
    const objectId = await collection.find({
      $expr: {
        $eq: [
          { $toString: '$trackingId' },
          '5ab9c3da31c2ab715d421285',
        ],
      },
    }).toArray();

    expect(double.map(item => item._id)).toEqual(['shipment-a']);
    expect(long.map(item => item._id)).toEqual(['shipment-a']);
    expect(decimal.map(item => item._id)).toEqual(['shipment-a']);
    expect(date.map(item => item._id)).toEqual(['shipment-a']);
    expect(objectId.map(item => item._id)).toEqual(['shipment-a']);
  });

  it('returns null for null and missing values', async () => {
    const nullLiteral = await collection.find({
      $expr: { $eq: [{ $toString: null }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const nullField = await collection.find({
      $expr: { $eq: [{ $toString: '$nullable' }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const missing = await collection.find({
      $expr: { $eq: [{ $toString: '$missing' }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullLiteral.map(item => item._id)).toEqual(['shipment-a', 'shipment-b']);
    expect(nullField.map(item => item._id)).toEqual(['shipment-a', 'shipment-b']);
    expect(missing.map(item => item._id)).toEqual(['shipment-a', 'shipment-b']);
  });

  it('returns no matches for a nonmatching converted value', async () => {
    const found = await collection.find({
      $expr: { $eq: [{ $toString: '$count' }, '9'] },
    }).toArray();

    expect(found).toEqual([]);
  });

  it('accepts one-item argument arrays', async () => {
    const found = await collection.find({
      $expr: { $eq: [{ $toString: ['$count'] }, '7'] },
    }).toArray();

    expect(found.map(item => item._id)).toEqual(['shipment-a']);
  });

  it('rejects values that cannot be converted to a string', async () => {
    const operation = collection.find({
      $expr: { $toString: new Code('function () { return 1; }') },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 241,
      message: expect.stringContaining(
        'Unsupported conversion from javascript to string in $convert',
      ),
    });
  });

  it.each([
    ['zero arguments', [], 0],
    ['multiple arguments', ['$count', '$ratio'], 2],
  ] as const)('rejects %s in array syntax', async (_label, operand, count) => {
    const operation = collection.find({
      $expr: { $toString: operand },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 50723,
      message: expect.stringContaining(
        `$toString requires a single argument, got ${count}`,
      ),
    });
  });

  it('preserves indexed sort and limit performance around post-load filtering', async () => {
    await collection.createIndex({ category: 1, score: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'priority',
      $expr: {
        $eq: [
          { $toString: '$count' },
          '7',
        ],
      },
    }, {
      sort: { score: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(item => item._id)).toEqual(['shipment-a']);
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
