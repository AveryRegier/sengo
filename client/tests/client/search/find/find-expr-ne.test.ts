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

describe('SengoCollection $expr $ne operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Plot>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('s3').collection<Plot>('expression-ne-plots');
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

  it('compares expression values by value and type', async () => {
    const plots = await collection.find({
      $expr: { $ne: ['$left', '$right'] },
    }, { sort: { _id: 1 } }).toArray();

    expect(plots.map(plot => plot._id)).toEqual([
      'high', 'low', 'missing', 'null', 'text',
    ]);
  });

  it('treats missing and null as distinct values', async () => {
    const notNull = await collection.find({
      $expr: { $ne: ['$left', null] },
    }, { sort: { _id: 1 } }).toArray();
    const notMissing = await collection.find({
      $expr: { $ne: ['$left', '$absent'] },
    }, { sort: { _id: 1 } }).toArray();

    expect(notNull.map(plot => plot._id)).toEqual([
      'array', 'equal', 'high', 'low', 'missing', 'text',
    ]);
    expect(notMissing.map(plot => plot._id)).toEqual([
      'array', 'equal', 'high', 'low', 'null', 'text',
    ]);
  });

  it('rejects invalid arity', async () => {
    const operation = collection.find({
      $expr: { $ne: [1, 2, 3] },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16020 });
  });
});
