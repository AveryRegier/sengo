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

describe('$elemMatch projection evaluator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('projection-elemMatch-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertMany(recipes);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('projects the first embedded element matching all criteria', async () => {
    const found = await collection.find({ _id: 'stew' }, {
      projection: {
        stations: {
          $elemMatch: {
            load: { $gte: 10 },
            fragile: false,
          },
        },
      },
    }).toArray();

    expect(found).toEqual([{
      _id: 'stew',
      stations: [{ name: 'south', load: 20, fragile: false }],
    }]);
  });

  it('projects scalar array elements and omits arrays with no match', async () => {
    const scalar = await collection.find({ _id: 'stew' }, {
      projection: { ratings: { $elemMatch: { $gt: 90 } } },
    }).toArray();
    const noMatch = await collection.find({ _id: 'bisque' }, {
      projection: {
        _id: 1,
        cuisine: 1,
        stations: { $elemMatch: { load: { $gte: 100 } } },
      },
    }).toArray();

    expect(scalar).toEqual([{ _id: 'stew', ratings: [91] }]);
    expect(noMatch).toEqual([{ _id: 'bisque', cuisine: 'comfort' }]);
  });

  it('rejects non-object $elemMatch projection operands', async () => {
    const operation = collection.find({}, {
      projection: {
        stations: { $elemMatch: 3 },
      },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 31274,
    });
  });

  it('preserves indexed sort and limit document-load efficiency', async () => {
    await collection.createIndex({ cuisine: 1, rank: 1 });
    s3sim.clearLogs();

    const found = await collection.find({ cuisine: 'comfort' }, {
      sort: { rank: 1 },
      limit: 1,
      projection: {
        cuisine: 1,
        stations: {
          $elemMatch: {
            load: { $gte: 10 },
          },
        },
      },
    }).toArray();

    expect(found).toEqual([{
      _id: 'stew',
      cuisine: 'comfort',
      stations: [{ name: 'south', load: 20, fragile: false }],
    }]);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
