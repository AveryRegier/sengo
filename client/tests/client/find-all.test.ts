import { describe, it, expect, beforeEach } from 'vitest';
import { SengoClient } from '../../src/client/client';
import { SengoCollection } from '../../src/client/collection';
import { WithId } from '../../src/types';
import { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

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
});
