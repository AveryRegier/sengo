import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Plot = {
  _id: string;
  left?: number | null;
  right: number;
  enabled?: boolean | number | string | boolean[];
  group: string;
  rank: number;
};

describe('SengoCollection $expr $and operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Plot>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('s3').collection<Plot>('expression-and-plots');
    s3sim = new S3BucketSimulator();
    (collection.store as any).s3 = {
      send: s3sim.handleCommand.bind(s3sim),
    };

    await collection.insertMany([
      { _id: 'low', left: 3, right: 5, enabled: true, group: 'north', rank: 20 },
      { _id: 'equal', left: 5, right: 5, enabled: false, group: 'north', rank: 40 },
      { _id: 'high', left: 8, right: 5, enabled: true, group: 'south', rank: 30 },
      { _id: 'null', left: null, right: 5, enabled: 0, group: 'north', rank: 60 },
      { _id: 'missing', right: 5, enabled: '', group: 'north', rank: 70 },
      { _id: 'array', left: 0, right: 0, enabled: [], group: 'north', rank: 10 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('composes expression comparisons', async () => {
    const plots = await collection.find({
      $expr: {
        $and: [
          { $gte: ['$right', 5] },
          { $ne: ['$left', null] },
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(plots.map(plot => plot._id)).toEqual([
      'equal', 'high', 'low', 'missing',
    ]);
  });

  it('uses expression truthiness and an empty-operand identity', async () => {
    const allIds = ['array', 'equal', 'high', 'low', 'missing', 'null'];

    for (const expression of [
      { $and: [] },
      { $and: [[null], [false], [0], 'nonempty'] },
      { $and: true },
    ]) {
      const plots = await collection.find({ $expr: expression } as any, {
        sort: { _id: 1 },
      }).toArray();
      expect(plots.map(plot => plot._id)).toEqual(allIds);
    }

    const plots = await collection.find({
      $expr: { $and: false },
    } as any).toArray();
    expect(plots).toEqual([]);
  });

  it('combines with an index, sort, limit, and explain', async () => {
    await collection.createIndex({ group: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await collection.find({
      group: 'north',
      $expr: {
        $and: [
          { $lt: ['$left', '$right'] },
          { $not: [{ $eq: ['$enabled', false] }] },
        ],
      },
    }, {
      sort: { rank: 1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(result.result?.map(plot => plot._id)).toEqual(['low']);
    expect(result.executionStats?.documentsLoaded).toBe(2);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: '$expr',
        operator: '$expr',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
