import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  name: string;
  notes?: string | string[] | null | false | number;
  details?: {
    source?: string | null;
  };
  steps?: Array<{
    title?: string;
    temperature?: number;
  }>;
};

describe('$exists query operator (S3)', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertOne({ _id: 'absent', name: 'Absent' });
    await collection.insertOne({ _id: 'array-empty', name: 'Empty list', notes: [] });
    await collection.insertOne({ _id: 'array-values', name: 'Tagged', notes: ['quick', 'vegan'] });
    await collection.insertOne({ _id: 'empty-object', name: 'Details', details: {} });
    await collection.insertOne({ _id: 'empty-string', name: 'Blank', notes: '' });
    await collection.insertOne({ _id: 'false', name: 'False', notes: false });
    await collection.insertOne({
      _id: 'nested-null',
      name: 'Unknown source',
      details: { source: null },
    });
    await collection.insertOne({
      _id: 'nested-value',
      name: 'Known source',
      details: { source: 'family' },
    });
    await collection.insertOne({ _id: 'null', name: 'Null notes', notes: null });
    await collection.insertOne({ _id: 'number', name: 'Numeric notes', notes: 0 });
    await collection.insertOne({
      _id: 'steps-mixed',
      name: 'Mixed steps',
      steps: [{ title: 'prep' }, { temperature: 180 }],
    });
    await collection.insertOne({
      _id: 'steps-none',
      name: 'Unspecified temperature',
      steps: [{ title: 'serve' }],
    });
    await collection.insertOne({ _id: 'steps-empty', name: 'No steps', steps: [] });
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('distinguishes present falsy and null values from a missing field', async () => {
    const present = await collection.find({ notes: { $exists: true } }).toArray();
    const missing = await collection.find({ notes: { $exists: false } }).toArray();

    expect(present.map(recipe => recipe._id).sort()).toEqual([
      'array-empty',
      'array-values',
      'empty-string',
      'false',
      'null',
      'number',
    ]);
    expect(missing.map(recipe => recipe._id).sort()).toEqual([
      'absent',
      'empty-object',
      'nested-null',
      'nested-value',
      'steps-empty',
      'steps-mixed',
      'steps-none',
    ]);

    const documentGets = s3sim
      .getLogs()
      .filter(log => log.command === 'getObject' && log.key.includes('/data/'));
    expect(documentGets).toHaveLength(26);
  });

  it('checks dotted paths through embedded documents and arrays', async () => {
    await expect(
      collection.find({ 'details.source': { $exists: true } }).toArray(),
    ).resolves.toMatchObject([
      { _id: 'nested-null' },
      { _id: 'nested-value' },
    ]);
    await expect(
      collection.find({ 'steps.temperature': { $exists: true } }).toArray(),
    ).resolves.toMatchObject([{ _id: 'steps-mixed' }]);
    const absentTemperature = await collection
      .find({ 'steps.temperature': { $exists: false } })
      .toArray();

    expect(absentTemperature.map(recipe => recipe._id).sort()).toEqual([
      'absent',
      'array-empty',
      'array-values',
      'empty-object',
      'empty-string',
      'false',
      'nested-null',
      'nested-value',
      'null',
      'number',
      'steps-empty',
      'steps-none',
    ]);
  });

  it('combines field presence with another predicate on the same field', async () => {
    const recipes = await collection
      .find({ notes: { $exists: true, $nin: ['vegan'] } })
      .toArray();

    expect(recipes.map(recipe => recipe._id).sort()).toEqual([
      'array-empty',
      'empty-string',
      'false',
      'null',
      'number',
    ]);
  });

  it('scans incomplete indexes before applying limited presence-sensitive results', async () => {
    // Sengo enumerates present index keys but intentionally treats missing and
    // null final values as equivalent until post-load $exists validation. This
    // differs where MongoDB can distinguish every case, but bounds S3 GET costs.
    const indexed = client.db('s3').collection<{ rating?: number | null; score: number }>(
      'rated-recipes',
    );
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await indexed.insertOne({ _id: 'missing', score: 5 });
    await indexed.insertOne({ _id: 'null', rating: null, score: 20 });
    await indexed.insertOne({ _id: 'zero', rating: 0, score: 10 });
    await indexed.insertOne({ _id: 'rated', rating: 4, score: 40 });
    await indexed.createIndex([{ rating: 1 }, { score: 1 }]);
    s3sim.clearLogs();

    const recipes = await indexed.find(
      { rating: { $exists: true } },
      { sort: { score: 1 }, limit: 1 },
    ).toArray();

    expect(recipes).toMatchObject([{ _id: 'zero', rating: 0, score: 10 }]);
    const documentGets = s3sim
      .getLogs()
      .filter(log => log.command === 'getObject' && log.key.includes('/data/'));
    expect(documentGets).toHaveLength(4);
  });

  it('reports $exists as implemented in explain output', async () => {
    const explain = await collection.find(
      { notes: { $exists: true } },
      { explain: 'executionStats' },
    ) as any;

    expect(explain.executionStats.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'notes',
          operator: '$exists',
          implemented: true,
          appliedAt: 'postLoad',
        }),
      ]),
    );
  });
});
