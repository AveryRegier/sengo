import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Playlist = {
  _id: string;
  category: string;
  rank: number;
  tracks?: string[] | null;
};

describe('$size query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Playlist>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Playlist>('size-playlists');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'p1', category: 'sample', rank: 4, tracks: ['a', 'b', 'c', 'd'] },
      { _id: 'p2', category: 'sample', rank: 3, tracks: ['a', 'b'] },
      { _id: 'p3', category: 'sample', rank: 2, tracks: [] },
      { _id: 'p4', category: 'sample', rank: 1, tracks: null },
      { _id: 'p5', category: 'other', rank: 5 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('counts array fields and expression results', async () => {
    const direct = await collection.find({
      $expr: { $eq: [{ $size: '$tracks' }, 4] },
    }).toArray();
    const expression = await collection.find({
      $expr: {
        $eq: [
          { $size: { $slice: ['$tracks', 2] } },
          2,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    const empty = await collection.find({
      $expr: { $eq: [{ $size: '$tracks' }, 0] },
    }).toArray();

    expect(direct.map(playlist => playlist._id)).toEqual(['p1']);
    expect(expression.map(playlist => playlist._id)).toEqual(['p1', 'p2']);
    expect(empty.map(playlist => playlist._id)).toEqual(['p3']);
  });

  it.each([
    ['null', null, 'null'],
    ['missing', '$missing', 'missing'],
    ['string', 'tracks', 'string'],
    ['number', 7, 'int'],
  ] as const)('rejects a %s operand', async (_label, operand, type) => {
    const operation = collection.find({
      $expr: { $size: operand },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 17124,
      message: expect.stringContaining(`must be an array, but was of type: ${type}`),
    });
  });

  it('preserves indexed sort and limit performance around size', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: [{ $size: '$tracks' }, 4] },
    }, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(playlist => playlist._id)).toEqual(['p1']);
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
