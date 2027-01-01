import {
  Binary,
  BSONRegExp,
  BSONSymbol,
  Code,
  DBRef,
  Decimal128,
  Double,
  EJSON,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
} from 'bson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { S3BucketSimulator } from './S3BucketSimulator';

type PantryDocument = {
  _id: string | ObjectId;
  shelf?: string;
  amount?: unknown;
  objectId?: ObjectId;
  int32?: Int32;
  long?: Long;
  double?: Double;
  decimal?: Decimal128;
  binary?: Binary;
  uuid?: UUID;
  date?: Date;
  timestamp?: Timestamp;
  pattern?: BSONRegExp;
  script?: Code;
  reference?: DBRef;
  symbol?: BSONSymbol;
  minimum?: MinKey;
  maximum?: MaxKey;
  nested?: unknown[];
};

function createPantry(): Omit<PantryDocument, '_id'> {
  return {
    objectId: new ObjectId('64b000000000000000000002'),
    int32: new Int32(2147483647),
    long: Long.fromString('9007199254740993'),
    double: new Double(1.25),
    decimal: Decimal128.fromString('1234567890.1234567890'),
    binary: new Binary(Buffer.from([1, 2, 3, 4]), 5),
    uuid: new UUID('00112233-4455-6677-8899-aabbccddeeff'),
    date: new Date('2025-01-01T00:00:00.123Z'),
    timestamp: new Timestamp({ t: 1700000000, i: 7 }),
    pattern: new BSONRegExp('^saffron$', 'i'),
    script: new Code(
      'function (x) { return x + offset; }',
      { offset: new Int32(1) },
    ),
    reference: new DBRef(
      'pantries',
      new ObjectId('64b000000000000000000004'),
    ),
    symbol: new BSONSymbol('nutmeg'),
    minimum: new MinKey(),
    maximum: new MaxKey(),
    nested: [
      Long.fromString('9223372036854775807'),
      new ObjectId('64b000000000000000000003'),
    ],
  };
}

describe('S3 BSON type persistence', () => {
  let client: SengoClient;
  let collection: SengoCollection<PantryDocument>;
  let s3sim: S3BucketSimulator;

  beforeEach(() => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<PantryDocument>('bson-pantry');
    (collection.store as any).s3 = {
      send: s3sim.handleCommand.bind(s3sim),
    };
  });

  afterEach(async () => {
    await client.close();
  });

  it('round-trips BSON values at top level, in arrays, and as an ObjectId key', async () => {
    const pantry = createPantry();
    const id = new ObjectId('64b000000000000000000001');
    await collection.insertOne({ ...pantry, _id: id });
    s3sim.clearLogs();

    const stored = await collection.findOne({ _id: id });

    expect(stored?._id).toBeInstanceOf(ObjectId);
    expect(stored?.objectId).toBeInstanceOf(ObjectId);
    expect(stored?.int32).toBeInstanceOf(Int32);
    expect(stored?.long).toBeInstanceOf(Long);
    expect(stored?.double).toBeInstanceOf(Double);
    expect(stored?.decimal).toBeInstanceOf(Decimal128);
    expect(stored?.binary).toBeInstanceOf(Binary);
    expect(stored?.uuid).toBeInstanceOf(UUID);
    expect(stored?.date).toBeInstanceOf(Date);
    expect(stored?.timestamp).toBeInstanceOf(Timestamp);
    expect(stored?.pattern).toBeInstanceOf(BSONRegExp);
    expect(stored?.script).toBeInstanceOf(Code);
    expect(stored?.reference).toBeInstanceOf(DBRef);
    expect(stored?.symbol).toBeInstanceOf(BSONSymbol);
    expect(stored?.minimum).toBeInstanceOf(MinKey);
    expect(stored?.maximum).toBeInstanceOf(MaxKey);
    expect(stored?.nested?.[0]).toBeInstanceOf(Long);
    expect(stored?.nested?.[1]).toBeInstanceOf(ObjectId);
    expect(EJSON.stringify(stored, { relaxed: false }))
      .toBe(EJSON.stringify({ ...pantry, _id: id }, { relaxed: false }));
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('uses persisted BSON values for exact matching and grouping equality', async () => {
    const pantry = createPantry();
    await collection.insertMany([
      { _id: 'exact', ...pantry },
      {
        _id: 'long',
        objectId: new ObjectId('64b000000000000000000002'),
        amount: Long.fromString('7'),
      },
      {
        _id: 'double',
        objectId: new ObjectId('64b000000000000000000002'),
        amount: new Double(7),
      },
      {
        _id: 'decimal',
        objectId: new ObjectId('64b000000000000000000003'),
        amount: Decimal128.fromString('7.0'),
      },
    ]);
    s3sim.clearLogs();

    const match = await collection.findOne({
      objectId: new ObjectId('64b000000000000000000002'),
      long: Long.fromString('9007199254740993'),
      decimal: Decimal128.fromString('1234567890.1234567890'),
    });
    const noMatch = await collection.findOne({
      objectId: new ObjectId('64b000000000000000000099'),
    });

    expect(match?._id).toBe('exact');
    expect(noMatch).toBeNull();
    expect(s3sim.getDocumentAccessLog()).toHaveLength(8);

    s3sim.clearLogs();
    const objectIds = await collection.distinct('objectId');
    const amounts = await collection.distinct('amount');

    expect(objectIds).toHaveLength(2);
    expect(objectIds.every(value => value instanceof ObjectId)).toBe(true);
    expect(objectIds.map(value => value.toString()).sort()).toEqual([
      '64b000000000000000000002',
      '64b000000000000000000003',
    ]);
    expect(amounts).toHaveLength(1);
    expect(Number(String(amounts[0]))).toBe(7);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(8);
  });

  it('converts persisted BSON values in query expressions', async () => {
    await collection.insertOne({ _id: 'conversion', ...createPantry() });
    s3sim.clearLogs();

    const result = await collection.find({
      $expr: {
        $and: [
          {
            $eq: [
              { $toString: '$objectId' },
              '64b000000000000000000002',
            ],
          },
          { $eq: [{ $toString: '$long' }, '9007199254740993'] },
          { $eq: [{ $toString: '$decimal' }, '1234567890.1234567890'] },
          { $eq: [{ $toString: '$date' }, '2025-01-01T00:00:00.123Z'] },
        ],
      },
    }).toArray();

    expect(result.map(document => document._id)).toEqual(['conversion']);
  });

  it('uses persisted numeric BSON values for an indexed sort with limit', async () => {
    await collection.insertMany([
      {
        _id: 'double',
        shelf: 'spices',
        amount: new Double(2),
      },
      {
        _id: 'decimal',
        shelf: 'spices',
        amount: Decimal128.fromString('1.5'),
      },
      {
        _id: 'long',
        shelf: 'spices',
        amount: Long.fromString('3'),
      },
    ]);
    await collection.createIndex({ shelf: 1, amount: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      { shelf: 'spices' },
      {
        sort: { amount: 1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(result.result?.map(document => document._id)).toEqual(['decimal']);
    expect(result.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });
});
