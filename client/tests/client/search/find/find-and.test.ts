import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';
import { GetObjectCommand } from '@aws-sdk/client-s3';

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

  it('uses natural ID lookups for scalar AND predicates and $eq expressions', async () => {
    await collection.insertOne({
      _id: 'id-indexed',
      name: 'Indexed',
      cuisine: 'Italian',
      rating: 5,
    });

    for (const query of [
      { _id: { $eq: 'id-indexed' } },
      { $and: [{ _id: 'id-indexed' }, { name: { $not: { $ne: 'Indexed' } } }] },
    ]) {
      s3sim.clearLogs();
      const explain = await collection.find(query, { explain: 'executionStats' });
      expect(explain.result?.map(recipe => recipe._id)).toEqual(['id-indexed']);
      expect(explain.executionStats?.stage).toBe('ID_LOOKUP');
      expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
    }
  });

  it('counts a fully indexed AND expression without loading documents', async () => {
    await collection.createIndex({ cuisine: 1 });
    s3sim.clearLogs();

    const explain = await collection.countDocuments(
      { $and: [{ cuisine: 'Italian' }] },
      { explain: 'executionStats' },
    );

    expect(explain.result).toBe(3);
    expect(explain.executionStats?.documentsLoaded).toBe(0);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
  });

  it('merges indexed $in partitions before loading the global top result', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      $and: [
        { cuisine: { $in: ['Spanish', 'Italian'] } },
        { rating: { $gte: 4 } },
      ],
    }, { sort: { rating: 1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    const documentFetches = s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    );
    expect(documentFetches).toHaveLength(1);
  });

  it('limits the equivalent implicit conjunction at the index', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      cuisine: 'Italian',
      rating: { $gte: 4 },
    }, { sort: { rating: 1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('limits an indexed conjunction with a matching sort before loading documents', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      $and: [
        { cuisine: 'Italian' },
        { rating: { $gte: 4 } },
      ],
    }, { sort: { rating: 1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('combines nested AND bounds on the indexed sort field before limiting', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      cuisine: 'Italian',
      $and: [
        { rating: { $gte: 3 } },
        { $and: [{ rating: { $lt: 5 } }] },
      ],
    }, { sort: { rating: -1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('loads sorted candidates until a residual AND clause matches', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      $and: [
        { cuisine: 'Italian' },
        { rating: { $gte: 3 } },
        { name: 'Pasta' },
      ],
    }, { sort: { rating: 1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });

  it('uses an indexed regex branch when another AND clause is negated', async () => {
    await collection.createIndex({ name: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      $and: [
        { name: { $regex: /^R/ } },
        { cuisine: { $not: { $ne: 'Italian' } } },
      ],
    }, { explain: 'executionStats' });

    expect(explain.result?.map(recipe => recipe.name).sort()).toEqual(['Ravioli', 'Risotto']);
    expect(explain.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'name', operator: '$regex', appliedAt: 'index' }),
      expect.objectContaining({ field: 'cuisine', operator: '$not', appliedAt: 'postLoad' }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });

  it('keeps an AND inside OR as a residual while traversing index order', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();

    const results = await collection.find({
      cuisine: 'Italian',
      $or: [
        { $and: [{ rating: { $gte: 4 } }, { name: 'Pasta' }] },
        { name: 'missing' },
      ],
    }, { sort: { rating: 1 }, limit: 1 }).toArray();

    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });

  it('does not narrow a mandatory field using an optional OR branch', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const results = await collection.find({
      cuisine: 'Italian',
      $or: [{ cuisine: 'Spanish' }, { name: 'Pasta' }],
    }, { sort: { rating: 1 }, limit: 1 }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
  });

  it('keeps conflicting indexed clauses as residual filters', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const query = { $and: [
      { cuisine: 'Italian' },
      { rating: { $gte: 3 } },
      { rating: { $gte: 5 } },
    ] };
    const explain = await collection.find(query, { sort: { rating: 1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(recipe => recipe.name)).toEqual(['Ravioli']);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'rating', operator: '$gte', appliedAt: 'index' }),
      expect.objectContaining({ field: 'rating', operator: '$gte', appliedAt: 'postLoad' }),
    ]));
  });

  it('does not filter or limit on a multikey final field', async () => {
    await collection.insertOne({ name: 'Mixed', cuisine: 'Italian', rating: [2, 5] });
    await collection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    s3sim.clearLogs();
    const results = await collection.find({
      $and: [{ cuisine: 'Italian' }, { rating: 5 }],
    }, { sort: { rating: 1 }, limit: 2 }).toArray();
    expect(results.map(recipe => recipe.name).sort()).toEqual(['Mixed', 'Ravioli']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(4);
  });

  it('updates and reloads unsafe final-field configuration without rebuilding an index', async () => {
    await collection.insertOne({ name: 'Mixed', cuisine: 'Italian', rating: [2, 5] });
    await collection.createIndex({ cuisine: 1, rating: 1 });
    await collection.createIndex({ name: 1, rating: 1 });
    s3sim.clearLogs();
    await collection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);

    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    const indexes = await reopened.listIndexes();
    expect(indexes.find(index => index.name === 'cuisine_1_rating_1')).toMatchObject({ finalFieldUnsafe: true });
    expect(indexes.find(index => index.name === 'name_1_rating_1')).not.toHaveProperty('finalFieldUnsafe');
    s3sim.clearLogs();
    const explain = await reopened.find({ cuisine: 'Italian', rating: 5 }, {
      sort: { rating: 1 }, limit: 2, explain: 'executionStats',
    });
    expect(explain.result?.map(recipe => recipe.name).sort()).toEqual(['Mixed', 'Ravioli']);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'rating', appliedAt: 'postLoad' }),
    ]));
    expect(explain.executionStats?.indexSortLimitOptimization.used).toBe(false);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(4);

    await reopened.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: false });
    const reopenedAgain = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopenedAgain.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    expect((await reopenedAgain.listIndexes()).find(index => index.name === 'cuisine_1_rating_1'))
      .toMatchObject({ finalFieldUnsafe: false });
  });

  it('preserves unique compound entries and enforcement when changing the flag', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 }, { unique: true });
    const keys = s3sim.listObjects('recipes/indices/cuisine_1_rating_1/');
    const before = keys.map(key => s3sim.getFile(key));
    expect(keys).toHaveLength(2);
    s3sim.clearLogs();
    await collection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
    expect(keys.map(key => s3sim.getFile(key))).toEqual(before);
    await expect(collection.createIndex({ cuisine: 1, rating: 1 }, {
      unique: false, finalFieldUnsafe: false,
    })).rejects.toThrow('different uniqueness');

    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    expect((await reopened.listIndexes()).find(index => index.name === 'cuisine_1_rating_1'))
      .toMatchObject({ unique: true, finalFieldUnsafe: true });
    await expect(reopened.insertOne({ name: 'Duplicate', cuisine: 'Italian', rating: 5 }))
      .rejects.toMatchObject({ code: 11000 });
  });

  it('optimizes legacy compound entries without safety metadata', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const key = 'recipes/indices/cuisine_1_rating_1/Italian.json';
    const entry = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id, value]: [string, number]) => [id, value])));
    s3sim.clearLogs();
    const results = await collection.find({
      $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }],
    }, { sort: { rating: 1 }, limit: 1 }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('reads compound entries with extra safety fields', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const key = 'recipes/indices/cuisine_1_rating_1/Italian.json';
    const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id, value]) => [id, value, false])));
    s3sim.clearLogs();
    const fast = await collection.find({ cuisine: 'Italian', rating: { $gte: 4 } }, {
      sort: { rating: 1 }, limit: 1,
    }).toArray();
    expect(fast.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);

  });

  it('trusts a single ID-only compound entry and filters candidates after loading', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const key = 'recipes/indices/cuisine_1_rating_1/Italian.json';
    const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    s3sim.clearLogs();
    const explain = await collection.find({
      $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }],
    }, { sort: { rating: 1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'rating', operator: '$gte', appliedAt: 'postLoad' }),
    ]));
    expect(explain.executionStats?.documentsLoaded).toBe(2);
    expect(explain.executionStats?.indexSortLimitOptimization.used).toBe(true);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);

    s3sim.clearLogs();
    const residual = await collection.find({ cuisine: 'Italian', name: 'Ravioli' }, {
      sort: { rating: 1 }, limit: 1,
    }).toArray();
    expect(residual.map(recipe => recipe.name)).toEqual(['Ravioli']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);

    s3sim.clearLogs();
    expect(await collection.countDocuments({ cuisine: 'Italian', rating: { $gte: 4 } })).toBe(2);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);

    s3sim.clearLogs();
    const reversed = await collection.find({ cuisine: 'Italian' }, {
      sort: { rating: -1 }, limit: 1,
    }).toArray();
    expect(reversed.map(recipe => recipe.name)).toEqual(['Ravioli']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);

    await collection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    s3sim.clearLogs();
    const fallback = await collection.find({ cuisine: 'Italian' }, {
      sort: { rating: -1 }, limit: 1,
    }).toArray();
    expect(fallback.map(recipe => recipe.name)).toEqual(['Ravioli']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);
  });

  it('merges ID-only compound entries rather than trusting their concatenated order', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    for (const cuisine of ['Italian', 'Spanish']) {
      const key = `recipes/indices/cuisine_1_rating_1/${cuisine}.json`;
      const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
      s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    }
    s3sim.clearLogs();
    const results = await collection.find({ cuisine: { $in: ['Spanish', 'Italian'] } }, {
      sort: { rating: 1 }, limit: 1,
    }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Risotto']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
  });

  it('merges mixed-format entries with residual filters, descending order, and safety fallback', async () => {
    await collection.insertMany([
      { name: 'French low', cuisine: 'French', rating: 2 },
      { name: 'French high', cuisine: 'French', rating: 6 },
    ]);
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const key = 'recipes/indices/cuisine_1_rating_1/French.json';
    const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    const filter = { cuisine: { $in: ['French', 'Italian', 'Missing'] } };

    let active = 0;
    let maxActive = 0;
    (collection.store as any).s3 = {
      send: async (command: unknown) => {
        if (!(command instanceof GetObjectCommand) || !command.input.Key?.includes('/data/')) {
          return s3sim.handleCommand(command);
        }
        active++;
        maxActive = Math.max(maxActive, active);
        try {
          await new Promise(resolve => setTimeout(resolve, 10));
          return await s3sim.handleCommand(command);
        } finally {
          active--;
        }
      },
    };
    s3sim.clearLogs();
    const explain = await collection.find(filter, {
      sort: { rating: 1 }, limit: 2, explain: 'executionStats',
    });
    expect(explain.result?.map(recipe => recipe.name)).toEqual(['French low', 'Risotto']);
    expect(explain.executionStats?.documentsLoaded).toBe(3);
    expect(explain.executionStats?.indexSortLimitOptimization.used).toBe(true);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);
    expect(maxActive).toBe(2);

    s3sim.clearLogs();
    const residual = await collection.find({ ...filter, rating: { $gte: 4 } }, {
      sort: { rating: 1 }, limit: 1,
    }).toArray();
    expect(residual.map(recipe => recipe.name)).toEqual(['Pasta']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(4);

    s3sim.clearLogs();
    const descending = await collection.find(filter, { sort: { rating: -1 }, limit: 1 }).toArray();
    expect(descending.map(recipe => recipe.name)).toEqual(['French high']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);

    await collection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    s3sim.clearLogs();
    const fallback = await collection.find(filter, { sort: { rating: 1 }, limit: 1 }).toArray();
    expect(fallback.map(recipe => recipe.name)).toEqual(['French low']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(5);
  });

  it('deduplicates document heads and skips missing documents during a merge', async () => {
    await collection.insertOne({ _id: 'shared', name: 'Shared', cuisine: ['Italian', 'Spanish'], rating: 1 });
    await collection.createIndex({ cuisine: 1, rating: 1 });
    for (const cuisine of ['Italian', 'Spanish']) {
      const key = `recipes/indices/cuisine_1_rating_1/${cuisine}.json`;
      const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
      if (cuisine === 'Italian') s3sim.deleteObject(`recipes/data/${entry[1][0]}.json`);
      s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    }
    s3sim.clearLogs();
    const results = await collection.find({ cuisine: { $in: ['Italian', 'Spanish'] } }, {
      sort: { rating: 1 }, limit: 2,
    }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Shared', 'Pasta']);
    const reads = s3sim.getDocumentAccessLog();
    expect(reads).toHaveLength(4);
    expect(reads.filter(key => key === 'recipes/data/shared.json')).toHaveLength(1);
  });

  it('propagates document read errors during a merge', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const key = 'recipes/indices/cuisine_1_rating_1/Italian.json';
    const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    (collection.store as any).s3 = {
      send: async (command: unknown) => {
        if (command instanceof GetObjectCommand && command.input.Key?.includes('/data/')) {
          throw Object.assign(new Error('Access denied'), { name: 'AccessDenied' });
        }
        return s3sim.handleCommand(command);
      },
    };
    await expect(collection.find({ cuisine: { $in: ['Italian', 'Spanish'] } }, {
      sort: { rating: 1 }, limit: 1,
    }).toArray()).rejects.toThrow('Access denied');
  });

  it('uses the stored direction of a descending ID-only compound entry', async () => {
    await collection.createIndex({ cuisine: 1, rating: -1 });
    const key = 'recipes/indices/cuisine_1_rating_-1/Italian.json';
    const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    for (const [direction, name] of [[-1, 'Ravioli'], [1, 'Risotto']] as const) {
      s3sim.clearLogs();
      const results = await collection.find({ cuisine: 'Italian' }, {
        sort: { rating: direction }, limit: 1,
      }).toArray();
      expect(results.map(recipe => recipe.name)).toEqual([name]);
      expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
    }
  });

  it('merges descending index entries in the requested ascending direction', async () => {
    await collection.createIndex({ cuisine: 1, rating: -1 });
    for (const cuisine of ['Italian', 'Spanish']) {
      const key = `recipes/indices/cuisine_1_rating_-1/${cuisine}.json`;
      const entry: [string, number][] = JSON.parse(s3sim.getFile(key)!);
      s3sim.putObject(key, JSON.stringify(entry.map(([id]) => id)));
    }
    s3sim.clearLogs();
    const results = await collection.find({ cuisine: { $in: ['Spanish', 'Italian'] } }, {
      sort: { rating: 1 }, limit: 1,
    }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Risotto']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
  });

  it('rejects malformed final-field safety metadata', async () => {
    s3sim.putObject('recipes/indices/cuisine_1_rating_1.json', JSON.stringify({
      name: 'cuisine_1_rating_1',
      keys: [{ field: 'cuisine', order: 1 }, { field: 'rating', order: 1 }],
      finalFieldUnsafe: 'true',
    }));
    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await expect(reopened.listIndexes()).rejects.toThrow('Invalid finalFieldUnsafe metadata');
  });

  it('does not limit before sorting mixed value types', async () => {
    await collection.insertOne({ name: 'String rating', cuisine: 'Italian', rating: '2' });
    await collection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    s3sim.clearLogs();
    const query = { $and: [{ cuisine: 'Italian' }] };
    const sorted = await collection.find(query, { sort: { rating: 1 } }).toArray();
    const limited = await collection.find(query, { sort: { rating: 1 }, limit: 1 }).toArray();
    expect(limited[0]).toEqual(sorted[0]);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(8);
  });

  it('loads ordered candidates concurrently without exceeding the minimum for residual filters', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    let active = 0;
    let maxActive = 0;
    (collection.store as any).s3 = {
      send: async (command: unknown) => {
        if (!(command instanceof GetObjectCommand) || !command.input.Key?.includes('/data/')) {
          return s3sim.handleCommand(command);
        }
        active++;
        maxActive = Math.max(maxActive, active);
        try {
          await new Promise(resolve => setTimeout(resolve, 10));
          return await s3sim.handleCommand(command);
        } finally {
          active--;
        }
      },
    };
    s3sim.clearLogs();
    const results = await collection.find({
      cuisine: 'Italian', name: { $in: ['Pasta', 'Ravioli'] },
    }, { sort: { rating: 1 }, limit: 2 }).toArray();
    expect(results.map(recipe => recipe.name)).toEqual(['Pasta', 'Ravioli']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);
    expect(maxActive).toBe(2);
  });

  it('uses index order for numeric-looking string IDs without type metadata', async () => {
    await collection.insertOne({ _id: '2', name: 'Indexed', cuisine: 'Italian', rating: 2 });
    await collection.insertOne({ _id: '10', name: 'Indexed', cuisine: 'Italian', rating: 10 });
    await collection.createIndex({ name: 1 });
    s3sim.clearLogs();
    const results = await collection.find({ name: 'Indexed' }, { sort: { _id: 1 }, limit: 1 }).toArray();
    expect(results.map(recipe => recipe._id)).toEqual(['10']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('uses ID ordering for legacy compound entries without safety metadata', async () => {
    await collection.insertOne({ _id: '2', name: 'Two', cuisine: 'Japanese', rating: 2 });
    await collection.insertOne({ _id: '10', name: 'Ten', cuisine: 'Japanese', rating: 10 });
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const key = 'recipes/indices/cuisine_1_rating_1/Japanese.json';
    const entry = JSON.parse(s3sim.getFile(key)!);
    s3sim.putObject(key, JSON.stringify(entry.map(([id, value]: [string, number]) => [id, value])));
    s3sim.clearLogs();
    const results = await collection.find({ cuisine: 'Japanese' }, { sort: { _id: 1 }, limit: 1 }).toArray();
    expect(results.map(recipe => recipe._id)).toEqual(['10']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('uses index ID ordering by default without inspecting numeric ID types', async () => {
    await collection.insertOne({ _id: 2, name: 'Two', cuisine: 'Japanese', rating: 2 });
    await collection.insertOne({ _id: 10, name: 'Ten', cuisine: 'Japanese', rating: 10 });
    await collection.createIndex({ cuisine: 1 });
    s3sim.clearLogs();
    const results = await collection.find({ cuisine: 'Japanese' }, { sort: { _id: 1 }, limit: 1 }).toArray();
    expect(results.map(recipe => recipe._id)).toEqual([10]);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('sorts numeric IDs after loading candidates when ID ordering is marked unsafe', async () => {
    await collection.insertOne({ _id: 2, name: 'Two', cuisine: 'Japanese', rating: 2 });
    await collection.insertOne({ _id: 10, name: 'Ten', cuisine: 'Japanese', rating: 10 });
    await collection.createIndex({ cuisine: 1 });
    await collection.createIndex({ _id: 1 }, { idOrderingUnsafe: true });

    s3sim.clearLogs();
    const ascending = await collection.find(
      { cuisine: 'Japanese' }, { sort: { _id: 1 }, limit: 1, explain: 'executionStats' },
    );
    expect(ascending.result?.map(recipe => recipe._id)).toEqual([2]);
    expect(ascending.executionStats?.documentsLoaded).toBe(2);
    expect(ascending.executionStats?.indexSortLimitOptimization.used).toBe(false);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);

    s3sim.clearLogs();
    const descending = await collection.find(
      { cuisine: 'Japanese' }, { sort: { _id: -1 }, limit: 1 },
    ).toArray();
    expect(descending.map(recipe => recipe._id)).toEqual([10]);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
  });

  it('applies residual filters before limiting when ID ordering is marked unsafe', async () => {
    await collection.insertOne({ _id: 10, name: 'Skip', cuisine: 'Japanese', rating: 10 });
    await collection.insertOne({ _id: 2, name: 'Match', cuisine: 'Japanese', rating: 2 });
    await collection.insertOne({ _id: 3, name: 'Match', cuisine: 'Japanese', rating: 3 });
    await collection.createIndex({ cuisine: 1 });
    await collection.createIndex({ _id: 1 }, { idOrderingUnsafe: true });
    s3sim.clearLogs();
    const result = await collection.findOne(
      { cuisine: 'Japanese', name: 'Match' }, { sort: { _id: 1 } },
    );
    expect(result?._id).toBe(2);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(3);
  });

  it('persists collection-wide unsafe ID ordering for every selected index', async () => {
    await collection.insertOne({ _id: '10', name: 'Indexed', cuisine: 'Japanese', rating: 10 });
    await collection.insertOne({ _id: 2, name: 'Indexed', cuisine: 'Japanese', rating: 2 });
    await collection.insertOne({ _id: '30', name: 'Other', cuisine: 'Korean', rating: 3 });
    await collection.insertOne({ _id: '40', name: 'Other', cuisine: 'Korean', rating: 4 });
    await collection.createIndex({ cuisine: 1 });
    await collection.createIndex({ name: 1 });
    s3sim.clearLogs();
    expect(await collection.createIndex({ _id: 1 }, { idOrderingUnsafe: true })).toBe('_id_');
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);

    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    expect(await reopened.listIndexes()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '_id_', idOrderingUnsafe: true }),
    ]));
    for (const [filter, indexName] of [
      [{ cuisine: 'Japanese' }, 'cuisine_1'],
      [{ name: 'Indexed' }, 'name_1'],
    ] as const) {
      s3sim.clearLogs();
      const explain = await reopened.find(filter, {
        sort: { _id: 1 }, limit: 1, explain: 'executionStats',
      });
      expect(explain.result?.map(recipe => recipe._id)).toEqual([2]);
      expect(explain.executionStats?.indexName).toBe(indexName);
      expect(explain.executionStats?.documentsLoaded).toBe(2);
      expect(explain.executionStats?.indexSortLimitOptimization.used).toBe(false);
      expect(s3sim.getDocumentAccessLog()).toHaveLength(2);
    }

    await reopened.createIndex({ _id: 1 }, { idOrderingUnsafe: false });
    const reopenedAgain = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopenedAgain.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    expect(await reopenedAgain.listIndexes()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '_id_', idOrderingUnsafe: false }),
    ]));
    s3sim.clearLogs();
    const fast = await reopenedAgain.find({ cuisine: 'Korean' }, {
      sort: { _id: 1 }, limit: 1, explain: 'executionStats',
    });
    expect(fast.result?.map(recipe => recipe._id)).toEqual(['30']);
    expect(fast.executionStats?.documentsLoaded).toBe(1);
    expect(fast.executionStats?.indexSortLimitOptimization.used).toBe(true);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
  });

  it('rejects invalid ID index metadata instead of silently enabling fast ordering', async () => {
    s3sim.putObject('recipes/indices/_id_.json', JSON.stringify({
      name: '_id_', keys: [{ field: '_id', order: 1 }], idOrderingUnsafe: 'true',
    }));
    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await expect(reopened.listIndexes()).rejects.toThrow('Invalid _id index metadata');
  });

  it('accepts ID index metadata without the optional ordering flag', async () => {
    s3sim.putObject('recipes/indices/_id_.json', JSON.stringify({
      name: '_id_', keys: [{ field: '_id', order: 1 }],
    }));
    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    expect(await reopened.listIndexes()).toEqual([{ v: 2, key: { _id: 1 }, name: '_id_' }]);
  });

  it('preserves multikey final-field matches on the memory backend', async () => {
    const memoryCollection = new SengoClient().db('memory').collection<Recipe>('recipes');
    await memoryCollection.insertOne({ name: 'Mixed', cuisine: 'Italian', rating: [2, 5] });
    await memoryCollection.insertOne({ name: 'Five', cuisine: 'Italian', rating: 5 });
    await memoryCollection.createIndex({ cuisine: 1, rating: 1 }, { finalFieldUnsafe: true });
    const results = await memoryCollection.find({
      $and: [{ cuisine: 'Italian' }, { rating: 5 }],
    }, { sort: { rating: 1 }, limit: 2 }).toArray();
    expect(results.map(recipe => recipe.name).sort()).toEqual(['Five', 'Mixed']);
  });

  it('uses the actual chosen index in explain output', async () => {
    await collection.createIndex({ cuisine: 1 });
    await collection.createIndex({ cuisine: 1, rating: 1 });
    const explain = await collection.find({
      $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }],
    }, { sort: { rating: 1 }, limit: 1, explain: 'executionStats' });
    expect(explain.executionStats?.indexName).toBe('cuisine_1_rating_1');
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'rating', operator: '$gte', appliedAt: 'index' }),
    ]));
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
