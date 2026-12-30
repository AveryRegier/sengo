import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Plot = {
  _id: string;
  left?: number | string | null | boolean[];
  right?: number | boolean[];
};

describe('SengoCollection $expr $or operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Plot>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('s3').collection<Plot>('expression-or-plots');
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

  it('matches when any expression is true', async () => {
    const plots = await collection.find({
      $expr: {
        $or: [
          { $lt: ['$left', 4] },
          { $gt: ['$left', 7] },
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(plots.map(plot => plot._id)).toEqual([
      'array', 'high', 'low', 'missing', 'null', 'text',
    ]);
  });

  it('uses expression truthiness and an empty-operand identity', async () => {
    const allIds = ['array', 'equal', 'high', 'low', 'missing', 'null', 'text'];

    for (const expression of [
      { $or: [[false], false] },
      { $or: true },
    ]) {
      const plots = await collection.find({ $expr: expression } as any, {
        sort: { _id: 1 },
      }).toArray();
      expect(plots.map(plot => plot._id)).toEqual(allIds);
    }

    for (const expression of [{ $or: [] }, { $or: false }]) {
      const plots = await collection.find({ $expr: expression } as any).toArray();
      expect(plots).toEqual([]);
    }
  });
});
