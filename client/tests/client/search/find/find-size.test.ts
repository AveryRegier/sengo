import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  cuisine: string;
  rank?: number;
  ingredients?: unknown;
  courses?: Array<{ ingredients?: unknown }>;
};

describe('$size query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('size-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    for (const recipe of [
      { _id: 'two', cuisine: 'Italian', rank: 2, ingredients: ['tomato', 'basil'] },
      { _id: 'one', cuisine: 'Italian', rank: 1, ingredients: ['saffron'] },
      { _id: 'zero', cuisine: 'Italian', rank: 3, ingredients: [] },
      { _id: 'three', cuisine: 'French', rank: 4, ingredients: ['flour', 'butter', 'egg'] },
      {
        _id: 'nested',
        cuisine: 'French',
        rank: 5,
        ingredients: [['tomato'], ['basil', 'olive']],
      },
      { _id: 'scalar', cuisine: 'Italian', rank: 6, ingredients: 'salt' },
      { _id: 'null', cuisine: 'Italian', rank: 7, ingredients: null },
      { _id: 'object', cuisine: 'Italian', rank: 8, ingredients: { primary: 'rice' } },
      { _id: 'missing', cuisine: 'Italian', rank: 9 },
      {
        _id: 'courses',
        cuisine: 'Fusion',
        rank: 10,
        courses: [
          { ingredients: ['lime'] },
          { ingredients: ['lime', 'chili'] },
        ],
      },
    ]) {
      await collection.insertOne(recipe);
    }
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('matches arrays by exact length without matching non-array values', async () => {
    const pairs = await collection.find({ ingredients: { $size: 2 } }).toArray();
    const empty = await collection.find({ ingredients: { $size: 0 } }).toArray();
    const absent = await collection.find({ ingredients: { $size: 9 } }).toArray();

    expect(pairs.map(recipe => recipe._id).sort()).toEqual(['nested', 'two']);
    expect(empty.map(recipe => recipe._id)).toEqual(['zero']);
    expect(absent).toEqual([]);
  });

  it('matches array fields reached through dotted paths', async () => {
    const single = await collection.find({
      'courses.ingredients': { $size: 1 },
    }).toArray();
    const pair = await collection.find({
      'courses.ingredients': { $size: 2 },
    }).toArray();

    expect(single.map(recipe => recipe._id)).toEqual(['courses']);
    expect(pair.map(recipe => recipe._id)).toEqual(['courses']);
  });

  it('supports $not and includes scalar, null, and missing fields', async () => {
    const recipes = await collection.find({
      ingredients: { $not: { $size: 2 } },
    }).toArray();

    expect(recipes.map(recipe => recipe._id).sort()).toEqual([
      'courses',
      'missing',
      'null',
      'object',
      'one',
      'scalar',
      'three',
      'zero',
    ]);
  });

  it.each([
    ['negative', -1, /non-negative number/],
    ['fractional', 1.5, /integer/],
    ['string', '2', /number/],
    ['null', null, /number/],
    ['array', [], /number/],
    ['object', {}, /number/],
    ['boolean', true, /number/],
  ])('rejects an invalid %s operand', async (_label, operand, message) => {
    const empty = client.db('s3').collection<Recipe>('empty-size-recipes');
    (empty.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    const operation = empty.find({ ingredients: { $size: operand } }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 2 });
    await expect(operation).rejects.toThrow(message);
  });

  it('validates operands nested inside $not', async () => {
    const empty = client.db('s3').collection<Recipe>('empty-size-not-recipes');
    (empty.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await expect(empty.find({
      ingredients: { $not: { $size: -1 } },
    }).toArray()).rejects.toMatchObject({
      name: 'MongoServerError',
      code: 2,
      message: expect.stringMatching(/non-negative number/),
    });
  });

  it('uses an indexed companion filter, evaluates post-load, and stops after enough matches', async () => {
    await collection.createIndex({ cuisine: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      { cuisine: 'Italian', ingredients: { $size: 2 } },
      { sort: { rank: 1 }, limit: 1, explain: 'executionStats' },
    );

    expect(result.result?.map(recipe => recipe._id)).toEqual(['two']);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.documentsLoaded).toBe(2);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'cuisine',
        operator: '$eq',
        implemented: true,
        appliedAt: 'index',
      }),
      expect.objectContaining({
        field: 'ingredients',
        operator: '$size',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
