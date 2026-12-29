import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import type { WithId } from '../../../../src/types';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  name: string;
  ingredients: string[];
};

describe('SengoCollection $all operator support', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let docs: WithId<Recipe>[];
  let s3sim: S3BucketSimulator;
  let s3Client: { send: (cmd: any) => any };

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    s3Client = { send: s3sim.handleCommand.bind(s3sim) };
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('recipes');
    (collection.store as any).s3 = s3Client;

    const recipes = [
      { _id: 'r1', name: 'Ratatouille', ingredients: ['tomato', 'eggplant', 'basil', 'garlic', 'olive oil'] },
      { _id: 'r2', name: 'Panzanella', ingredients: ['bread', 'tomato', 'basil', 'olive oil'] },
      { _id: 'r3', name: 'Minestrone', ingredients: ['tomato', 'beans'] },
      { _id: 'r4', name: 'Pesto Pasta', ingredients: ['basil', 'garlic', 'pasta'] },
    ];

    docs = [];
    for (const recipe of recipes) {
      const result = await collection.insertOne(recipe);
      docs.push({ ...recipe, _id: result.insertedId });
    }

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('finds documents whose array field contains all specified values', async () => {
    const found = await collection.find({ ingredients: { $all: ['olive oil', 'tomato', 'basil'] } }).toArray();

    expect(found.length).toBe(2);
    expect(found.map(d => d._id.toString()).sort()).toEqual(['r1', 'r2']);

    const logs = s3sim.getLogs();
    const documentFetches = logs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/')
    );
    expect(documentFetches.length).toBeLessThanOrEqual(4);
  });

  it('finds documents when all specified values are a single element', async () => {
    const found = await collection.find({ ingredients: { $all: ['beans'] } }).toArray();

    expect(found.length).toBe(1);
    expect(found[0]._id.toString()).toBe('r3');
  });

  it('is equivalent to an $and of per-value matches', async () => {
    const allResult = await collection.find({ ingredients: { $all: ['olive oil', 'garlic', 'basil'] } }).toArray();
    const andResult = await collection.find({
      $and: [
        { ingredients: 'olive oil' },
        { ingredients: 'garlic' },
        { ingredients: 'basil' },
      ],
    }).toArray();

    expect(allResult.map(d => d._id.toString()).sort()).toEqual(
      andResult.map(d => d._id.toString()).sort()
    );
  });

  it('matches no documents when given an empty array', async () => {
    const found = await collection.find({ ingredients: { $all: [] } }).toArray();

    expect(found.length).toBe(0);
    expect(found).toEqual([]);
  });

  it('returns no documents when a value matches nothing', async () => {
    const found = await collection.find({ ingredients: { $all: ['truffle'] } }).toArray();

    expect(found.length).toBe(0);
  });

  it('matches values in numeric arrays and single (non-array) values', async () => {
    const ovens = client.db('s3').collection<{ _id: string; label: string; temps: number | number[] }>('ovens');
    (ovens.store as any).s3 = s3Client;

    await ovens.insertOne({ _id: 'o1', label: 'array match', temps: [180, 200, 220] });
    await ovens.insertOne({ _id: 'o2', label: 'scalar match', temps: 200 });
    await ovens.insertOne({ _id: 'o3', label: 'no match', temps: [100, 120] });

    const found = await ovens.find({ temps: { $all: [200] } }).toArray();

    expect(found.length).toBe(2);
    expect(found.map(d => d._id.toString()).sort()).toEqual(['o1', 'o2']);
  });

  it('matches nested arrays as elements or as the field value itself', async () => {
    const bundles = client.db('s3').collection<{ _id: string; label: string; bundle: string[] | string[][] }>('bundles');
    (bundles.store as any).s3 = s3Client;

    await bundles.insertOne({ _id: 'b1', label: 'contains nested array', bundle: [['tomato', 'basil'], ['bread', 'cheese']] });
    await bundles.insertOne({ _id: 'b2', label: 'equals nested array', bundle: ['tomato', 'basil'] });
    await bundles.insertOne({ _id: 'b3', label: 'only partial elements', bundle: [['tomato'], ['basil']] });

    const found = await bundles.find({ bundle: { $all: [['tomato', 'basil']] } }).toArray();

    expect(found.length).toBe(2);
    expect(found.map(d => d._id.toString()).sort()).toEqual(['b1', 'b2']);

    const reversed = await bundles.find({
      bundle: { $all: [['basil', 'tomato']] },
    }).toArray();

    expect(reversed).toEqual([]);
  });

  it('matches duplicate operands and null or missing values', async () => {
    const recipesWithDuplicates = client.db('s3').collection<{
      _id: string;
      ingredients?: unknown;
    }>('duplicate-all-recipes');
    (recipesWithDuplicates.store as any).s3 = s3Client;

    await recipesWithDuplicates.insertOne({ _id: 'array', ingredients: ['salt', 'salt'] });
    await recipesWithDuplicates.insertOne({ _id: 'scalar', ingredients: 'salt' });
    await recipesWithDuplicates.insertOne({ _id: 'null', ingredients: null });
    await recipesWithDuplicates.insertOne({ _id: 'missing' });

    const duplicate = await recipesWithDuplicates.find({
      ingredients: { $all: ['salt', 'salt'] },
    }).toArray();
    const nullish = await recipesWithDuplicates.find({
      ingredients: { $all: [null] },
    }).toArray();

    expect(duplicate.map(recipe => recipe._id).sort()).toEqual(['array', 'scalar']);
    expect(nullish.map(recipe => recipe._id).sort()).toEqual(['missing', 'null']);
  });

  it('applies $elemMatch operands independently across array elements', async () => {
    const recipesWithSteps = client.db('s3').collection<{
      _id: string;
      steps: Array<{ action: string; minutes: number }>;
      additions: Array<{ name: string; amount: number }>;
    }>('all-steps-recipes');
    (recipesWithSteps.store as any).s3 = s3Client;

    await recipesWithSteps.insertOne({
      _id: 'complete',
      steps: [
        { action: 'mix', minutes: 3 },
        { action: 'bake', minutes: 18 },
      ],
      additions: [{ name: 'salt', amount: 2 }],
    });
    await recipesWithSteps.insertOne({
      _id: 'incomplete',
      steps: [
        { action: 'mix', minutes: 3 },
        { action: 'rest', minutes: 20 },
      ],
      additions: [{ name: 'salt', amount: 1 }],
    });

    const matched = await recipesWithSteps.find({
      steps: {
        $all: [
          { $elemMatch: { action: 'mix', minutes: { $lte: 3 } } },
          { $elemMatch: { action: 'bake', minutes: { $gte: 15 } } },
        ],
      },
    }).toArray();
    const dotted = await recipesWithSteps.find({
      'steps.action': { $all: ['mix', 'bake'] },
    }).toArray();
    const embedded = await recipesWithSteps.find({
      additions: { $all: [{ name: 'salt', amount: 2 }] },
    }).toArray();

    expect(matched.map(recipe => recipe._id)).toEqual(['complete']);
    expect(dotted.map(recipe => recipe._id)).toEqual(['complete']);
    expect(embedded.map(recipe => recipe._id)).toEqual(['complete']);
  });

  it.each([
    ['null', null],
    ['number', 3],
    ['string', 'basil'],
    ['boolean', true],
    ['object', { value: 'basil' }],
  ])('rejects a %s operand', async (_label, operand) => {
    const operation = collection.find({
      ingredients: { $all: operand },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 2,
      message: expect.stringContaining('$all needs an array'),
    });
  });

  it('integrates with index, sort, and limit', async () => {
    await collection.createIndex({ name: 1 });
    s3sim.clearLogs();

    const found = await collection
      .find({ ingredients: { $all: ['olive oil', 'basil'] } }, { sort: { name: 1 }, limit: 1 })
      .toArray();

    expect(found.length).toBe(1);
    expect(found[0].name).toBe('Panzanella');

    const logs = s3sim.getLogs();
    const documentFetches = logs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/')
    );
    expect(documentFetches.length).toBeLessThanOrEqual(4);
  });

  it('reports post-load evaluation and loads only candidates through the indexed limit', async () => {
    const rankedRecipes = client.db('s3').collection<{
      _id: string;
      cuisine: string;
      rank: number;
      ingredients: string[];
    }>('ranked-all-recipes');
    (rankedRecipes.store as any).s3 = s3Client;

    await rankedRecipes.insertMany([
      { _id: 'partial', cuisine: 'Italian', rank: 1, ingredients: ['tomato'] },
      { _id: 'full', cuisine: 'Italian', rank: 2, ingredients: ['tomato', 'basil'] },
      { _id: 'later', cuisine: 'Italian', rank: 3, ingredients: ['basil', 'tomato'] },
    ]);
    await rankedRecipes.createIndex({ cuisine: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await rankedRecipes.find(
      {
        cuisine: 'Italian',
        ingredients: { $all: ['tomato', 'basil'] },
      },
      {
        sort: { rank: 1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(result.result?.map(recipe => recipe._id)).toEqual(['full']);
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
        operator: '$all',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
