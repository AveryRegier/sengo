import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type CatalogEntry = {
  _id: string;
  category: string;
  rank: number;
  details?: Record<string, unknown> | null;
  price?: number;
};

describe('$setField query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<CatalogEntry>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<CatalogEntry>('set-field-catalog');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'a',
        category: 'sample',
        rank: 3,
        details: { name: 'cedar', shared: 'first' },
        price: 5,
      },
      {
        _id: 'b',
        category: 'sample',
        rank: 2,
        details: { name: 'maple', shared: 'only' },
        price: 2,
      },
      { _id: 'c', category: 'sample', rank: 1, details: {} },
      { _id: 'd', category: 'sample', rank: 0, details: null },
      { _id: 'e', category: 'other', rank: 4 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('adds a dotted field name without traversing nested objects', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $objectToArray: {
              $setField: {
                field: 'price.usd',
                input: '$details',
                value: '$price',
              },
            },
          },
          [
            { k: 'name', v: 'cedar' },
            { k: 'shared', v: 'first' },
            { k: 'price.usd', v: 5 },
          ],
        ],
      },
    } as any).toArray();

    expect(found.map(entry => entry._id)).toEqual(['a']);
  });

  it('updates and removes top-level fields immutably', async () => {
    const updated = await collection.find({
      $expr: {
        $eq: [
          {
            $setField: {
              field: 'shared',
              input: '$details',
              value: 'new',
            },
          },
          { name: 'cedar', shared: 'new' },
        ],
      },
    } as any).toArray();
    const removed = await collection.find({
      $expr: {
        $eq: [
          {
            $setField: {
              field: 'shared',
              input: '$details',
              value: '$$REMOVE',
            },
          },
          { name: 'cedar' },
        ],
      },
    } as any).toArray();

    expect(updated.map(entry => entry._id)).toEqual(['a']);
    expect(removed.map(entry => entry._id)).toEqual(['a']);
  });

  it('returns null for null and missing inputs', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $setField: { field: 'x', input: '$details', value: 1 } },
          null,
        ],
      },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(found.map(entry => entry._id)).toEqual(['d', 'e']);
  });

  it.each([
    [
      'a scalar input',
      { $setField: { field: 'x', input: 7, value: 1 } },
      4161105,
      "$setField requires 'input' to evaluate to type Object",
    ],
    [
      'a non-string field',
      { $setField: { field: 7, input: '$details', value: 1 } },
      4161107,
      "$setField requires 'field' to evaluate to type String",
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

  it('preserves indexed sort and limit performance around field updates', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          {
            $objectToArray: {
              $setField: {
                field: 'price.usd',
                input: '$details',
                value: '$price',
              },
            },
          },
          [
            { k: 'name', v: 'cedar' },
            { k: 'shared', v: 'first' },
            { k: 'price.usd', v: 5 },
          ],
        ],
      },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(entry => entry._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
