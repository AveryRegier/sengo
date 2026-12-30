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

describe('SengoCollection $expr $lte operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Plot>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('s3').collection<Plot>('expression-lte-plots');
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

  it('includes equal values with BSON ordering', async () => {
    const plots = await collection.find({
      $expr: { $lte: ['$left', '$right'] },
    }, { sort: { _id: 1 } }).toArray();

    expect(plots.map(plot => plot._id)).toEqual([
      'array', 'equal', 'low', 'missing', 'null',
    ]);
  });

  it('rejects invalid arity', async () => {
    const operation = collection.find({
      $expr: { $lte: [1] },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16020 });
  });
});
