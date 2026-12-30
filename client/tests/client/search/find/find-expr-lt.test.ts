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

describe('SengoCollection $expr $lt operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Plot>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('s3').collection<Plot>('expression-lt-plots');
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

  it('uses BSON ordering for expression values', async () => {
    const plots = await collection.find({
      $expr: { $lt: ['$left', '$right'] },
    }, { sort: { _id: 1 } }).toArray();

    expect(plots.map(plot => plot._id)).toEqual(['low', 'missing', 'null']);
  });

  it.each([
    ['zero arguments', { $lt: [] }],
    ['one argument', { $lt: [1] }],
    ['three arguments', { $lt: [1, 2, 3] }],
  ] as const)('rejects %s', async (_label, expression) => {
    const operation = collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 16020 });
  });
});
