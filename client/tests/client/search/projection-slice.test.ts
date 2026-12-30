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
  details: {
    color: string;
    aliases: string[];
  };
  stations: Array<{
    name: string;
    load: number;
  }>;
};

const recipes: Recipe[] = [
  {
    _id: 'stew',
    cuisine: 'comfort',
    rank: 1,
    ratings: [72, 91, 88, 95, 61],
    details: {
      color: 'amber',
      aliases: ['broth', 'stock', 'consomme'],
    },
    stations: [
      { name: 'north', load: 5 },
      { name: 'south', load: 20 },
      { name: 'east', load: 35 },
    ],
  },
  {
    _id: 'bisque',
    cuisine: 'comfort',
    rank: 2,
    ratings: [40, 50],
    details: {
      color: 'red',
      aliases: ['puree'],
    },
    stations: [
      { name: 'south', load: 2 },
      { name: 'west', load: 12 },
    ],
  },
];

describe('$slice projection evaluator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('projection-slice-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertMany(recipes);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('supports positive, negative, zero, and oversized slices', async () => {
    const { _id: _ignored, ...recipeWithoutId } = recipes[0];
    const positive = await collection.find({ _id: 'stew' }, {
      projection: { ratings: { $slice: 2 } },
    }).toArray();
    const negativeWithInclusion = await collection.find({ _id: 'stew' })
      .project({
        _id: 0,
        cuisine: 1,
        ratings: { $slice: -2 },
      })
      .toArray();
    const zero = await collection.find({ _id: 'stew' }, {
      projection: { _id: 0, ratings: { $slice: 0 } },
    }).toArray();
    const oversized = await collection.find({ _id: 'bisque' }, {
      projection: { ratings: { $slice: 20 } },
    }).toArray();

    expect(positive).toEqual([{ ...recipes[0], ratings: [72, 91] }]);
    expect(negativeWithInclusion).toEqual([{
      cuisine: 'comfort',
      ratings: [95, 61],
    }]);
    expect(zero).toEqual([{ ...recipeWithoutId, ratings: [] }]);
    expect(oversized).toEqual([recipes[1]]);
  });

  it('supports forward and backward skip-count slices', async () => {
    const forward = await collection.find({ _id: 'stew' }, {
      projection: { ratings: { $slice: [1, 3] } },
    }).toArray();
    const backward = await collection.find({ _id: 'stew' }, {
      projection: { ratings: { $slice: [-2, 8] } },
    }).toArray();
    const pastEnd = await collection.find({ _id: 'stew' }, {
      projection: { ratings: { $slice: [20, 2] } },
    }).toArray();

    expect(forward).toEqual([{ ...recipes[0], ratings: [91, 88, 95] }]);
    expect(backward).toEqual([{ ...recipes[0], ratings: [95, 61] }]);
    expect(pastEnd).toEqual([{ ...recipes[0], ratings: [] }]);
  });

  it('applies embedded slices with inclusion and exclusion semantics', async () => {
    const included = await collection.find({ _id: 'stew' }, {
      projection: {
        cuisine: 1,
        'details.aliases': { $slice: 2 },
      },
    }).toArray();
    const excluded = await collection.find({ _id: 'stew' }, {
      projection: {
        _id: 0,
        'details.aliases': { $slice: 1 },
      },
    }).toArray();

    expect(included).toEqual([{
      _id: 'stew',
      cuisine: 'comfort',
      details: { aliases: ['broth', 'stock'] },
    }]);
    expect(excluded).toEqual([{
      cuisine: 'comfort',
      rank: 1,
      ratings: [72, 91, 88, 95, 61],
      details: {
        color: 'amber',
        aliases: ['broth'],
      },
      stations: [
        { name: 'north', load: 5 },
        { name: 'south', load: 20 },
        { name: 'east', load: 35 },
      ],
    }]);
  });

  it('rejects invalid counts and projection path collisions', async () => {
    const invalidCount = collection.find({}, {
      projection: { ratings: { $slice: [1, -2] } },
    }).toArray();
    const pathCollision = collection.find({}, {
      projection: {
        stations: { $slice: 1 },
        'stations.name': 0,
      },
    }).toArray();

    await expect(invalidCount).rejects.toBeInstanceOf(MongoServerError);
    await expect(invalidCount).rejects.toMatchObject({ code: 28724 });
    await expect(pathCollision).rejects.toBeInstanceOf(MongoServerError);
    await expect(pathCollision).rejects.toMatchObject({ code: 31249 });
  });

  it('preserves indexed sort and limit document-load efficiency', async () => {
    await collection.createIndex({ cuisine: 1, rank: 1 });
    s3sim.clearLogs();

    const found = await collection.find({ cuisine: 'comfort' }, {
      sort: { rank: 1 },
      limit: 1,
      projection: {
        cuisine: 1,
        'details.aliases': { $slice: 1 },
      },
    }).toArray();

    expect(found).toEqual([{
      _id: 'stew',
      cuisine: 'comfort',
      details: { aliases: ['broth'] },
    }]);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
