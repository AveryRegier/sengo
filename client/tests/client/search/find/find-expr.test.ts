import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  category: string;
  guestScore: number;
  chefScore: number;
  rating: number;
  votes: number;
  tags?: string[];
  stock?: number | null;
};

describe('SengoCollection $expr query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('expr-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'savory',
        guestScore: 9,
        chefScore: 8,
        rating: 9.4,
        votes: 1500,
        tags: ['quick', 'vegan'],
        stock: null,
      },
      {
        _id: 'r2',
        category: 'savory',
        guestScore: 7,
        chefScore: 8,
        rating: 9.3,
        votes: 700,
        tags: ['quick'],
      },
      {
        _id: 'r3',
        category: 'sweet',
        guestScore: 10,
        chefScore: 10,
        rating: 9.6,
        votes: 4000,
        tags: ['vegan'],
        stock: 3,
      },
      {
        _id: 'r4',
        category: 'sweet',
        guestScore: 3,
        chefScore: 4,
        rating: 8.9,
        votes: 2000,
        tags: [],
        stock: 0,
      },
      {
        _id: 'r5',
        category: 'savory',
        guestScore: 6,
        chefScore: 5,
        rating: 9.8,
        votes: 100,
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('compares fields from the same document', async () => {
    const found = await collection
      .find({ $expr: { $gt: ['$guestScore', '$chefScore'] } }, { sort: { _id: 1 } })
      .toArray();

    expect(found.map(recipe => recipe._id)).toEqual(['r1', 'r5']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(5);
  });

  it('evaluates conditional arithmetic expressions with sort and limit', async () => {
    const found = await collection.find({
      $expr: {
        $gt: [
          {
            $cond: {
              if: { $gte: ['$votes', 1000] },
              then: { $multiply: ['$rating', 1.0] },
              else: { $multiply: ['$rating', 0.5] },
            },
          },
          9,
        ],
      },
    }, {
      sort: { rating: -1 },
      limit: 2,
    }).toArray();

    expect(found.map(recipe => recipe._id)).toEqual(['r3', 'r1']);
  });

  it('uses expression equality for null, missing fields, and arrays', async () => {
    const nullStock = await collection.find({
      $expr: { $eq: ['$stock', null] },
    }, {
      sort: { _id: 1 },
    }).toArray();
    const quickAndVegan = await collection.find({
      $expr: { $eq: ['$tags', ['quick', 'vegan']] },
    }).toArray();

    expect(nullStock.map(recipe => recipe._id)).toEqual(['r1']);
    expect(quickAndVegan.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it('accepts boolean constant expressions', async () => {
    const all = await collection.find({ $expr: true }, { sort: { _id: 1 } }).toArray();
    const none = await collection.find({ $expr: false }).toArray();

    expect(all.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(none).toEqual([]);
  });

  it('uses indexed regular predicates and limits post-load expression fetches', async () => {
    await collection.createIndex({ category: 1, guestScore: 1 });
    s3sim.clearLogs();

    const result = await collection.find({
      category: 'savory',
      $expr: { $gte: ['$guestScore', '$chefScore'] },
    }, {
      sort: { guestScore: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(result.result?.map(recipe => recipe._id)).toEqual(['r1']);
    expect(result.executionStats?.documentsLoaded).toBe(1);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'category',
        operator: '$eq',
        implemented: true,
        appliedAt: 'index',
      }),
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

  it.each([
    [
      'wrong comparison arity',
      { $gt: ['$guestScore'] },
      16020,
      'Expression $gt takes exactly 2 arguments',
    ],
    [
      'unknown expression operator',
      { $wat: ['$guestScore', 1] },
      168,
      "Unrecognized expression '$wat'",
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });
});
