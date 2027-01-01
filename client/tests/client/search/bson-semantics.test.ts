import { Int32, Long, ObjectId } from 'bson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type ValueDocument = {
  _id: string | ObjectId;
  value: unknown;
};

describe('BSON equality and ordering integration', () => {
  let client: SengoClient;
  let collection: SengoCollection<ValueDocument>;
  let simulator: S3BucketSimulator;

  beforeEach(() => {
    client = new SengoClient();
    simulator = new S3BucketSimulator();
    collection = client.db('s3').collection<ValueDocument>('bson-values');
    (collection.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
  });

  afterEach(async () => {
    await client.close();
  });

  it('uses one numeric identity for query, index, distinct, and sort', async () => {
    await collection.insertMany([
      { _id: 'number', value: 1 },
      { _id: 'int32', value: new Int32(1) },
      { _id: 'long', value: Long.fromString('1') },
      { _id: 'string', value: '1' },
      { _id: 'later', value: 2 },
    ]);
    await collection.createIndex({ value: 1 });
    simulator.clearLogs();

    const equal = await collection.find({ value: 1 }, {
      sort: { value: 1, _id: 1 },
    }).toArray();
    const distinct = await collection.distinct('value');
    const sorted = await collection.find({}, {
      sort: { value: 1, _id: 1 },
    }).toArray();

    expect(equal.map(document => document._id).sort()).toEqual([
      'int32',
      'long',
      'number',
    ]);
    expect(distinct).toHaveLength(3);
    expect(sorted.slice(0, 3).map(document => document.value.toString()))
      .toEqual(['1', '1', '1']);
    expect(simulator.getIndexAccessLogDetailed()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: expect.stringContaining('/indices/value_1/1.json'),
        }),
      ]),
    );
  });

  it('keeps embedded-document equality ordered across query and distinct', async () => {
    await collection.insertMany([
      { _id: 'a', value: { region: 'north', zone: 1 } },
      { _id: 'b', value: { zone: 1, region: 'north' } },
    ]);

    const result = await collection.find({
      value: { region: 'north', zone: 1 },
    }).toArray();
    const distinct = await collection.distinct('value');

    expect(result.map(document => document._id)).toEqual(['a']);
    expect(distinct).toHaveLength(2);
  });

  it('enforces equivalent BSON numeric values as one unique index key', async () => {
    await collection.createIndex({ value: 1 }, { unique: true });
    await collection.insertOne({ _id: 'number', value: 1 });

    await expect(collection.insertOne({
      _id: 'int32',
      value: new Int32(1),
    })).rejects.toMatchObject({ name: 'DuplicateKeyError', code: 11000 });
  });

  it('uses ObjectId identity consistently for _id and reference fields', async () => {
    const id = new ObjectId('66c000000000000000000000');
    await collection.insertOne({ _id: id, value: id });
    simulator.clearLogs();

    await expect(collection.findOne({ _id: id.toHexString() }))
      .resolves.toMatchObject({ _id: id });
    await expect(collection.findOne({ _id: { $in: [id.toHexString()] } }))
      .resolves.toMatchObject({ _id: id });
    await expect(collection.findOne({ _id: { $ne: 'different-id' } }))
      .resolves.toMatchObject({ _id: id });
    await expect(collection.findOne({ value: id.toHexString() }))
      .resolves.toMatchObject({ _id: id });
    expect(simulator.getDocumentAccessLog()).toHaveLength(4);
  });

  it('uses one non-unique index entry for ObjectId and matching hexadecimal references', async () => {
    const id = new ObjectId('66c000000000000000000010');
    await collection.insertMany([
      { _id: 'object-id', value: id },
      { _id: 'hex-string', value: id.toHexString() },
      { _id: 'other', value: 'other' },
    ]);
    await collection.createIndex({ value: 1 });
    simulator.clearLogs();

    const byObjectId = await collection.find(
      { value: id },
      { explain: 'executionStats' },
    );
    const byHex = await collection.find(
      { value: id.toHexString() },
      { explain: 'executionStats' },
    );
    expect(byObjectId.result?.map(document => document._id).sort()).toEqual([
      'hex-string',
      'object-id',
    ]);
    expect(byHex.result?.map(document => document._id).sort()).toEqual([
      'hex-string',
      'object-id',
    ]);
    expect(byObjectId.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          indexEffect: expect.objectContaining({ kind: 'exact' }),
        }),
      ]),
    );
  });

  it('enforces ObjectId reference equivalence in unique indexes', async () => {
    const id = new ObjectId('66c000000000000000000011');
    await collection.createIndex({ value: 1 }, { unique: true });
    await collection.insertOne({ _id: 'object-id', value: id });

    await expect(collection.insertOne({
      _id: 'hex-string',
      value: id.toHexString(),
    })).rejects.toMatchObject({ name: 'DuplicateKeyError', code: 11000 });

    await expect(collection.findOne({ value: id.toHexString() }))
      .resolves.toMatchObject({ _id: 'object-id' });
  });

  it('keeps memory index semantics consistent for ObjectId references', async () => {
    const memory = client.db('memory').collection<ValueDocument>('memory-references');
    const id = new ObjectId('66c000000000000000000012');
    await memory.insertMany([
      { _id: 'object-id', value: id },
      { _id: 'hex-string', value: id.toHexString() },
    ]);
    await memory.createIndex({ value: 1 });

    const matches = await memory.find({ value: id.toHexString() }).toArray();
    expect(matches.map(document => document._id).sort()).toEqual([
      'hex-string',
      'object-id',
    ]);
  });

  it('normalizes uppercase hexadecimal reference lookups without changing formats', async () => {
    const id = new ObjectId('66c000000000000000000013');
    await collection.insertOne({ _id: 'lower', value: id });
    await collection.createIndex({ value: 1 });
    simulator.clearLogs();

    await expect(collection.findOne({
      value: id.toHexString().toUpperCase(),
    })).resolves.toMatchObject({ _id: 'lower' });
    expect(simulator.getDocumentAccessLog()).toHaveLength(1);

    const upper = client.db('s3').collection<ValueDocument>('upper-reference');
    (upper.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
    await upper.insertOne({
      _id: 'upper',
      value: id.toHexString().toUpperCase(),
    });
    await upper.createIndex({ value: 1 });
    simulator.clearLogs();

    await expect(upper.findOne({ value: id }))
      .resolves.toMatchObject({ _id: 'upper' });
    expect(simulator.getDocumentAccessLog()).toHaveLength(1);
  });

  it('reads uppercase hexadecimal values already present in the current format', async () => {
    const id = new ObjectId('66c000000000000000000014');
    const current = client.db('s3').collection<ValueDocument>('current-uppercase');
    (current.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
    await current.insertOne({
      _id: 'stored-upper',
      value: id.toHexString().toUpperCase(),
    });
    await current.createIndex({ value: 1 });

    const state = simulator.dump();
    const lowerKey = Object.keys(state).find(key =>
      key.startsWith(`current-uppercase/indices/value_1/${id.toHexString()}`)
    );
    expect(lowerKey).toBeDefined();
    const upperKey = lowerKey!.replace(
      `${id.toHexString()}.json`,
      `${id.toHexString().toUpperCase()}.json`,
    );
    simulator.putObject(upperKey, state[lowerKey!]);
    simulator.deleteObject(lowerKey!);
    simulator.clearLogs();

    await expect(current.findOne({ value: id.toHexString() }))
      .resolves.toMatchObject({ _id: 'stored-upper' });
    expect(simulator.getDocumentAccessLog()).toHaveLength(1);
    expect(simulator.getIndexAccessLogDetailed().filter(entry =>
      entry.command === 'getObject'
    )).toHaveLength(2);
  });
});
