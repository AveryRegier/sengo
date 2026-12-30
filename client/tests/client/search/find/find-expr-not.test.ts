import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Plot = {
  _id: string;
  left?: number | string | null | boolean[];
  right?: number | boolean[];
};

describe('SengoCollection $expr $not operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Plot>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('s3').collection<Plot>('expression-not-plots');
    const s3sim = new S3BucketSimulator();
    (collection.store as any).s3 = {
      send: s3sim.handleCommand.bind(s3sim),
    };

    await collection.insertMany([
      { _id: 'low', left: 3, right: 5 },
      { _id: 'equal', left: 5, right: 5 },
      { _id: 'high', left: 8, right: 5 },
      { _id: 'text', left: '4', right: 5 },
      { _id: 'null', left: null, right: 5 },
      { _id: 'missing', right: 5 },
      { _id: 'array', left: [false], right: [false] },
    ]);
  });

  afterEach(async () => {
    await client.close();
  });

  it('negates an expression comparison', async () => {
    const plots = await collection.find({
      $expr: {
        $not: [{ $gte: ['$left', '$right'] }],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(plots.map(plot => plot._id)).toEqual(['low', 'missing', 'null']);
  });

  it('uses MongoDB expression truthiness', async () => {
    const allIds = ['array', 'equal', 'high', 'low', 'missing', 'null', 'text'];

    const truthy = await collection.find({
      $expr: { $not: [[false]] },
    } as any).toArray();
    const falsy = await collection.find({
      $expr: { $not: false },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(truthy).toEqual([]);
    expect(falsy.map(plot => plot._id)).toEqual(allIds);
  });

  it.each([
    ['zero arguments', { $not: [] }],
    ['two arguments', { $not: [true, false] }],
  ] as const)('rejects %s', async (_label, expression) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16020 });
  });
});
