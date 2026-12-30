import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { MongoServerError } from '../../../src/errors';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  cuisine: string;
  rank: number;
  ratings: number[];
  stations: Array<{
    name: string;
    load: number;
    fragile?: boolean;
  }>;
};

const recipes: Recipe[] = [
  {
    _id: 'stew',
    cuisine: 'comfort',
    rank: 1,
    ratings: [72, 91, 88, 95],
    stations: [
      { name: 'north', load: 5, fragile: true },
      { name: 'south', load: 20, fragile: false },
      { name: 'east', load: 35 },
    ],
  },
  {
    _id: 'bisque',
    cuisine: 'comfort',
    rank: 2,
    ratings: [40, 50],
    stations: [
      { name: 'south', load: 2, fragile: true },
      { name: 'west', load: 12 },
    ],
  },
];

describe('$ projection evaluator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('projection-positional-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertMany(recipes);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('projects the first scalar matching the query predicate', async () => {
    const found = await collection.find({
      _id: 'stew',
      ratings: { $gt: 90 },
    }, {
      projection: { _id: 0, 'ratings.$': 1 },
    }).toArray();

    expect(found).toEqual([{ ratings: [91] }]);
  });

  it('projects the first embedded array element matching dotted and $elemMatch queries', async () => {
    const dotted = await collection.find({
      _id: 'stew',
      'stations.name': 'south',
    }).project({ 'stations.$': 1 }).toArray();
    const elemMatch = await collection.find({
      _id: 'stew',
      stations: {
        $elemMatch: {
          load: { $gte: 20 },
          fragile: false,
        },
      },
    }, {
      projection: {
        _id: 0,
        cuisine: 1,
        'stations.$': 1,
      },
    }).toArray();

    expect(dotted).toEqual([{
      _id: 'stew',
      stations: [{ name: 'south', load: 20, fragile: false }],
    }]);
    expect(elemMatch).toEqual([{
      cuisine: 'comfort',
      stations: [{ name: 'south', load: 20, fragile: false }],
    }]);
  });

  it('rejects invalid placement and a query without a matching array element', async () => {
    const invalidPath = collection.find({})
      .project({ 'stations.$.load': 1 })
      .toArray();
    const unmatchedQuery = collection.find({ cuisine: 'comfort' }, {
      projection: { 'ratings.$': 1 },
    }).toArray();

    await expect(invalidPath).rejects.toBeInstanceOf(MongoServerError);
    await expect(invalidPath).rejects.toMatchObject({
      code: 31394,
    });
    await expect(unmatchedQuery).rejects.toBeInstanceOf(MongoServerError);
    await expect(unmatchedQuery).rejects.toMatchObject({
      code: 51246,
    });
  });

  it('preserves indexed sort and limit document-load efficiency', async () => {
    await collection.createIndex({ cuisine: 1, rank: 1 });
    s3sim.clearLogs();

    const found = await collection.find({
      cuisine: 'comfort',
      ratings: { $gt: 90 },
    }, {
      sort: { rank: 1 },
      limit: 1,
      projection: { 'ratings.$': 1 },
    }).toArray();

    expect(found).toEqual([{ _id: 'stew', ratings: [91] }]);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
