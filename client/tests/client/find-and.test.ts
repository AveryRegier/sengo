import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../src/client/client';
import { SengoCollection } from '../../src/client/collection';
import { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

type Recipe = {
  name: string;
  cuisine: string;
  rating: number;
};

describe('SengoCollection $and operator support', () => {
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    const client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertOne({ name: 'Ravioli', cuisine: 'Italian', rating: 5 });
    await collection.insertOne({ name: 'Risotto', cuisine: 'Italian', rating: 3 });
    await collection.insertOne({ name: 'Paella', cuisine: 'Spanish', rating: 5 });
    await collection.insertOne({ name: 'Pasta', cuisine: 'Italian', rating: 4 });
  });

  it('matches documents satisfying every expression', async () => {
    const results = await collection.find({
      $and: [
        { cuisine: 'Italian' },
        { rating: { $gte: 4 } },
      ],
    }).toArray();

    expect(results.map(recipe => recipe.name).sort()).toEqual(['Pasta', 'Ravioli']);
  });

  it('returns no documents when one expression is not satisfied', async () => {
    const results = await collection.find({
      $and: [
        { cuisine: 'Italian' },
        { rating: { $lt: 0 } },
      ],
    }).toArray();

    expect(results).toEqual([]);
  });

  it('rejects an empty expression list', async () => {
    await expect(collection.find({ $and: [] }).toArray())
      .rejects.toThrow('$and requires a non-empty array of query expressions');
  });

  it('matches separate constraints on the same field', async () => {
    const results = await collection.find({
      $and: [
        { rating: { $gte: 4 } },
        { rating: { $lt: 5 } },
      ],
    }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
  });

  it('uses an index for a mandatory clause before sorting and limiting', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      $and: [
        { cuisine: { $in: ['Italian', 'Spanish'] } },
        { rating: { $gte: 4 } },
      ],
    }, { sort: { rating: -1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Ravioli']);
    const documentFetches = s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    );
    expect(documentFetches).toHaveLength(3);
  });

  it('applies every clause when counting index candidates', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });

    const count = await collection.countDocuments({
      $and: [
        { cuisine: { $in: ['Italian', 'Spanish'] } },
        { rating: { $gte: 4 } },
      ],
    });

    expect(count).toBe(3);
  });

  it('reports the AND expression and indexed clauses in explain output', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });

    const explain = await collection.find({
      $and: [
        { cuisine: { $in: ['Italian', 'Spanish'] } },
        { rating: { $gte: 4 } },
      ],
    }, { explain: 'executionStats' }) as any;

    expect(explain.executionStats.stage).toBe('INDEX_LOOKUP');
    expect(explain.executionStats.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: '$and',
          operator: '$and',
          implemented: true,
          appliedAt: 'postLoad',
        }),
        expect.objectContaining({
          field: 'cuisine',
          operator: '$in',
          implemented: true,
          appliedAt: 'index',
        }),
      ]),
    );
  });

  it('works with the memory backend and reports the expression in explain', async () => {
    const client = new SengoClient();
    const memoryCollection = client.db('memory').collection<Recipe>('recipes');
    await memoryCollection.insertOne({ name: 'Ravioli', cuisine: 'Italian', rating: 5 });
    await memoryCollection.insertOne({ name: 'Paella', cuisine: 'Spanish', rating: 5 });

    const results = await memoryCollection.find({
      $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }],
    }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Ravioli']);

    const explain = await memoryCollection.find({
      $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }],
    }, { explain: 'executionStats' }) as any;
    expect(explain.executionStats.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: '$and',
          operator: '$and',
          implemented: true,
          appliedAt: 'postLoad',
        }),
      ]),
    );
  });
});
