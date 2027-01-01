import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { MongoServerError } from '../../../src/errors';
import type { WithId } from '../../../src/types';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  name: string;
  cuisine: string;
  prepMinutes: number;
};

describe('index hints', () => {
  let collection: SengoCollection<Recipe>;
  let simulator: S3BucketSimulator;
  let requests: string[];

  beforeEach(async () => {
    const client = new SengoClient();
    simulator = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('hinted-recipes');
    (collection.store as any).s3 = {
      send: async (command: any) => {
        requests.push(command.constructor.name);
        return simulator.handleCommand(command);
      },
    };
    requests = [];

    await collection.insertMany([
      { _id: 'r1', name: 'Risotto', cuisine: 'Italian', prepMinutes: 35 },
      { _id: 'r2', name: 'Ramen', cuisine: 'Japanese', prepMinutes: 20 },
      { _id: 'r3', name: 'Pasta', cuisine: 'Italian', prepMinutes: 50 },
      { _id: 'r4', name: 'Tagine', cuisine: 'Moroccan', prepMinutes: 45 },
      { _id: 'r5', name: 'Gyoza', cuisine: 'Japanese', prepMinutes: 10 },
    ]);
    await collection.createIndex({ cuisine: 1 });
    await collection.createIndex({ prepMinutes: 1 });
    await collection.createIndex({ cuisine: 1, prepMinutes: -1 });
    await collection.createIndex({ name: 1 }, { unique: true });
    simulator.clearLogs();
    requests = [];
  });

  const names = (documents: WithId<Recipe>[]) =>
    documents.map(document => document.name).sort();
  const ids = (documents: WithId<Recipe>[]) =>
    documents.map(document => document._id).sort();
  const orderedNames = (documents: WithId<Recipe>[]) =>
    documents.map(document => document.name);

  const documentFetches = () =>
    simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/')
    );
  const listRequests = () =>
    requests.filter(request => request === 'ListObjectsV2Command');
  const indexEntryFetches = () =>
    simulator.getLogs().filter(log =>
      log.command === 'getObject' &&
      log.key.includes('/indices/') &&
      log.key.slice(log.key.indexOf('/indices/') + '/indices/'.length)
        .includes('/')
    );
  const collectionListRequests = () =>
    simulator.getLogs().filter(log =>
      log.command === 'listObjectsV2' && log.key.includes('/data/')
    );

  function coldCollection(): SengoCollection<Recipe> {
    const cold = new SengoClient().db('s3')
      .collection<Recipe>('hinted-recipes');
    (cold.store as any).s3 = {
      send: (command: any) => simulator.handleCommand(command),
    };
    return cold;
  }

  function replaceIndexMetadata(
    indexName: string,
    change: (metadata: Record<string, any>) => void,
  ): void {
    const key = `hinted-recipes/indices/${indexName}.json`;
    const metadata = JSON.parse(simulator.dump()[key]);
    change(metadata);
    simulator.putObject(key, JSON.stringify(metadata));
  }

  it('keeps the normal indexed query path when no hint is supplied', async () => {
    const result = await collection.find({ cuisine: 'Italian' }).toArray();

    expect(names(result)).toEqual(['Pasta', 'Risotto']);
    expect(documentFetches()).toHaveLength(2);
  });

  it('anchors a safe named index through the cursor method', async () => {
    const byName = collection.find({ cuisine: 'Italian' })
      .hint('name_1');
    expect(simulator.getLogs()).toEqual([]);
    const namedResult = await byName.toArray();
    expect(names(namedResult)).toEqual(['Pasta', 'Risotto']);
    expect(documentFetches()).toHaveLength(2);
    const namedExplain = await collection.find({ cuisine: 'Italian' })
      .hint('name_1')
      .explain('queryPlanner') as any;

    expect(namedExplain.queryPlanner.winningPlan.indexName).toBe('name_1');
    expect(namedExplain.queryPlanner.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining(['name_1', 'cuisine_1']));
    expect(namedExplain.queryPlanner.winningPlan.hintContributed).toBe(true);
    expect(namedExplain.queryPlanner.candidatePlans)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          indexName: 'name_1',
          hinted: true,
          contributed: true,
        }),
      ]));
  });

  it('forces an index from the find options', async () => {
    const cursor = collection.find(
      { cuisine: 'Italian' },
      { hint: 'prepMinutes_1' },
    );
    expect(simulator.getLogs()).toEqual([]);

    const optionResult = await cursor.toArray();
    const optionExplain = await collection.find(
      { cuisine: 'Italian' },
      { hint: { cuisine: 1, prepMinutes: -1 }, explain: 'queryPlanner' },
    ) as any;

    expect(names(optionResult)).toEqual(['Pasta', 'Risotto']);
    expect(optionExplain.queryPlanner.winningPlan.indexName)
      .toBe('cuisine_1_prepMinutes_-1');
  });

  it('integrates a forced index with sort and limit at minimal document cost', async () => {
    const result = await collection.find({ cuisine: 'Italian' })
      .hint({ prepMinutes: 1 })
      .sort({ prepMinutes: -1 })
      .limit(1)
      .toArray();

    expect(names(result)).toEqual(['Pasta']);
    expect(documentFetches()).toHaveLength(1);
  });

  it('keeps exact sort and limit plans ahead of hinted sources', async () => {
    const result = await collection.find(
      { cuisine: 'Italian' },
      {
        hint: 'name_1',
        sort: { prepMinutes: -1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(names(result.result!)).toEqual(['Pasta']);
    expect(documentFetches()).toHaveLength(1);
    expect(result.queryPlanner!.winningPlan.indexName)
      .toBe('cuisine_1_prepMinutes_-1');
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(false);
    expect(result.queryPlanner!.winningPlan.hintReason)
      .toContain('exact-window');
  });

  it('preserves hinted-source and exact-window behavior across S3 and memory', async () => {
    const memory = new SengoClient().db('memory')
      .collection<Recipe>('hint-parity-recipes');
    await memory.insertMany([
      { _id: 'r1', name: 'Risotto', cuisine: 'Italian', prepMinutes: 35 },
      { _id: 'r2', name: 'Ramen', cuisine: 'Japanese', prepMinutes: 20 },
      { _id: 'r3', name: 'Pasta', cuisine: 'Italian', prepMinutes: 50 },
      { _id: 'r4', name: 'Tagine', cuisine: 'Moroccan', prepMinutes: 45 },
      { _id: 'r5', name: 'Gyoza', cuisine: 'Japanese', prepMinutes: 10 },
    ]);
    await memory.createIndex({ cuisine: 1 });
    await memory.createIndex({ cuisine: 1, prepMinutes: -1 });
    await memory.createIndex({ name: 1 }, { unique: true });

    const s3Hinted = await collection.find(
      { cuisine: 'Italian' },
      { hint: { name: 1 }, explain: 'executionStats' },
    );
    const memoryHinted = await memory.find(
      { cuisine: 'Italian' },
      { hint: { name: 1 }, explain: 'executionStats' },
    );
    expect(ids(memoryHinted.result!)).toEqual(ids(s3Hinted.result!));
    expect(memoryHinted.queryPlanner!.winningPlan.indexName).toBe('name_1');

    const s3Exact = await collection.find(
      { cuisine: 'Italian' },
      {
        hint: 'name_1',
        sort: { prepMinutes: -1 },
        limit: 1,
        explain: 'executionStats',
      },
    );
    const memoryExact = await memory.find(
      { cuisine: 'Italian' },
      {
        hint: 'name_1',
        sort: { prepMinutes: -1 },
        limit: 1,
        explain: 'executionStats',
      },
    );
    expect(ids(memoryExact.result!)).toEqual(ids(s3Exact.result!));
    expect(memoryExact.queryPlanner!.winningPlan.indexName)
      .toBe('cuisine_1_prepMinutes_-1');
  });

  it('uses the built-in _id index from its name or key pattern', async () => {
    const byName = await collection.findOne({}, {
      hint: '_id_',
      sort: { _id: -1 },
    });
    expect(byName?.name).toBe('Gyoza');
    expect(documentFetches()).toHaveLength(1);
    expect(listRequests()).toHaveLength(1);
    expect(simulator.getIndexAccessLog()).toEqual([]);

    requests = [];
    simulator.clearLogs();
    const byPattern = await collection.find({}, {
      hint: { _id: 1 },
      sort: { _id: -1 },
      limit: 1,
      explain: 'queryPlanner',
    });

    expect(orderedNames(byPattern.result!)).toEqual(['Gyoza']);
    expect(byPattern.queryPlanner!.winningPlan.indexName).toBe('_id_');
    expect(documentFetches()).toHaveLength(1);
    expect(listRequests()).toHaveLength(1);
    expect(simulator.getIndexAccessLog()).toEqual([]);
  });

  it('does not treat unsafe _id listing order as exact', async () => {
    await collection.insertMany([
      { _id: 10, name: 'Ten', cuisine: 'Numeric', prepMinutes: 10 },
      { _id: 2, name: 'Two', cuisine: 'Numeric', prepMinutes: 2 },
    ] as any);
    await collection.store.setIdOrderingUnsafe(true);
    simulator.clearLogs();
    requests = [];

    const result = await collection.find({}, {
      hint: '_id_',
      sort: { _id: 1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(result.result?.[0]?.name).toBe('Two');
    expect(result.queryPlanner!.winningPlan.indexName).toBe('_id_');
    expect(result.executionStats!.documentsLoaded).toBe(7);
  });

  it('reports a hinted _id regex lookup as a contributing source', async () => {
    const result = await collection.find(
      { _id: /^r/ as any },
      { hint: '_id_', explain: 'allPlansExecution' },
    );

    expect(result.result).toHaveLength(5);
    expect(result.queryPlanner!.winningPlan.hintedIndex).toBe('_id_');
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(true);
    expect(result.queryPlanner!.candidatePlans)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          indexName: '_id_',
          hinted: true,
          contributed: true,
        }),
      ]));
  });

  it('supports natural forward and reverse collection scans', async () => {
    const forward = await collection.find(
      { cuisine: 'Italian' },
      { hint: { $natural: 1 } },
    ).toArray();
    const reverseExplain = await collection.find({ cuisine: 'Italian' })
      .hint({ $natural: -1 })
      .explain('queryPlanner') as any;
    const reverse = await collection.find({ cuisine: 'Italian' })
      .hint({ $natural: -1 })
      .toArray();

    expect(orderedNames(forward)).toEqual(['Risotto', 'Pasta']);
    expect(orderedNames(reverse)).toEqual(['Pasta', 'Risotto']);
    expect(reverseExplain.queryPlanner.winningPlan.stage).toBe('COLLECTION_SCAN');
  });

  it('composes a hinted AND source without dropping its companion index', async () => {
    const result = await collection.find(
      { cuisine: 'Italian' },
      { hint: 'name_1', explain: 'executionStats' },
    );

    expect(names(result.result!)).toEqual(['Pasta', 'Risotto']);
    expect(documentFetches()).toHaveLength(2);
    expect(result.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining(['name_1', 'cuisine_1']));
    expect(result.executionStats!.indexEntriesLoaded).toBe(6);
  });

  it('anchors a complete unique AND hint after a cold reopen', async () => {
    await collection.insertOne({
      _id: 'r6',
      cuisine: 'Italian',
      prepMinutes: 5,
    } as Recipe);
    simulator.clearLogs();

    const result = await coldCollection().find(
      { cuisine: 'Italian' },
      { hint: 'name_1', explain: 'executionStats' },
    );

    expect(ids(result.result!)).toEqual(['r1', 'r3', 'r6']);
    expect(result.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining(['name_1', 'cuisine_1']));
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(true);
    expect(result.executionStats!.indexEntriesLoaded).toBe(7);
    expect(documentFetches()).toHaveLength(3);
    expect(indexEntryFetches()).toHaveLength(7);
    expect(collectionListRequests()).toHaveLength(0);
  });

  it('keeps companions when an existing hinted source is unusable', async () => {
    const store = collection.store as any;
    store.loadedIndexes = new Map();
    store.indexesLoaded = false;

    const result = await collection.find(
      { cuisine: 'Italian' },
      { hint: 'prepMinutes_1', explain: 'executionStats' },
    );

    expect(names(result.result!)).toEqual(['Pasta', 'Risotto']);
    expect(documentFetches()).toHaveLength(2);
    expect(result.queryPlanner!.winningPlan.indexName).toBe('cuisine_1');
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(false);
    expect(result.queryPlanner!.winningPlan.hintReason).toContain('could not');
  });

  it('reports unusable hint facts on scan fallback and _id fallback', async () => {
    const scan = await collection.find(
      { $expr: { $eq: ['$name', 'missing'] } },
      { hint: 'prepMinutes_1', explain: 'queryPlanner' },
    );
    const idFallback = await collection.find(
      { cuisine: 'Italian' },
      { hint: '_id_', explain: 'queryPlanner' },
    );

    expect(scan.queryPlanner!.winningPlan.stage).toBe('COLLECTION_SCAN');
    expect(scan.queryPlanner!.winningPlan.hintedIndex).toBe('prepMinutes_1');
    expect(scan.queryPlanner!.winningPlan.hintContributed).toBe(false);
    expect(scan.queryPlanner!.winningPlan.hintReason).toContain('could not');
    expect(idFallback.queryPlanner!.winningPlan.hintedIndex).toBe('_id_');
    expect(idFallback.queryPlanner!.winningPlan.hintContributed).toBe(false);
  });

  it('does not scan a non-unique sparse index as a candidate superset', async () => {
    await collection.insertOne({
      _id: 'r6',
      name: 'Focaccia',
      cuisine: 'Italian',
    } as Recipe);
    simulator.clearLogs();

    const result = await collection.find(
      { cuisine: 'Italian' },
      { hint: 'prepMinutes_1', explain: 'executionStats' },
    );

    expect(names(result.result!)).toEqual(['Focaccia', 'Pasta', 'Risotto']);
    expect(documentFetches()).toHaveLength(3);
    expect(result.queryPlanner!.winningPlan.indexName).toBe('cuisine_1');
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(false);
  });

  it('preserves every safe OR branch around a hinted branch', async () => {
    const result = await collection.find(
      {
        $or: [
          { cuisine: 'Italian' },
          { prepMinutes: 10 },
        ],
      },
      { hint: 'prepMinutes_1', explain: 'executionStats' },
    );

    expect(names(result.result!)).toEqual(['Gyoza', 'Pasta', 'Risotto']);
    expect(result.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining(['cuisine_1', 'prepMinutes_1']));
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(true);
    expect(documentFetches()).toHaveLength(3);
  });

  it('reports intersection companions inside logical OR trees', async () => {
    const result = await collection.find(
      {
        $or: [
          { cuisine: 'Italian', name: 'Risotto' },
          { prepMinutes: 10 },
        ],
      },
      { hint: 'name_1', explain: 'queryPlanner' },
    );

    expect(names(result.result!)).toEqual(['Gyoza', 'Risotto']);
    expect(result.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining([
        'name_1',
        'cuisine_1',
        'prepMinutes_1',
      ]));
  });

  it('anchors a safe full unique source for an otherwise unindexed OR branch', async () => {
    const result = await collection.find(
      {
        $or: [
          { cuisine: 'Italian' },
          { $expr: { $eq: ['$prepMinutes', 20] } },
        ],
      },
      { hint: 'name_1', explain: 'executionStats' },
    );

    expect(names(result.result!)).toEqual(['Pasta', 'Ramen', 'Risotto']);
    expect(result.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining(['name_1', 'cuisine_1']));
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(true);
  });

  it('anchors a complete unique OR hint after a cold reopen', async () => {
    simulator.clearLogs();

    const result = await coldCollection().find(
      {
        $or: [
          { cuisine: 'Italian' },
          { $expr: { $eq: ['$prepMinutes', 20] } },
        ],
      },
      { hint: 'name_1', explain: 'executionStats' },
    );

    expect(names(result.result!)).toEqual(['Pasta', 'Ramen', 'Risotto']);
    expect(result.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(expect.arrayContaining(['name_1', 'cuisine_1']));
    expect(result.queryPlanner!.winningPlan.hintContributed).toBe(true);
    expect(result.executionStats!.indexEntriesLoaded).toBe(11);
    expect(documentFetches()).toHaveLength(5);
    expect(indexEntryFetches()).toHaveLength(6);
    expect(collectionListRequests()).toHaveLength(0);
  });

  it.each(['stale', 'missing'])(
    'reconstructs unique hint coverage when ranking stats are %s',
    async statsState => {
      replaceIndexMetadata('name_1', metadata => {
        if (statsState === 'missing') {
          delete metadata.stats;
        } else {
          metadata.stats = {
            ...metadata.stats,
            indexedDocumentCount: 0,
            membershipCount: 10_000,
          };
        }
      });
      simulator.clearLogs();

      const result = await coldCollection().find(
        { cuisine: 'Italian' },
        { hint: 'name_1', explain: 'executionStats' },
      );

      expect(names(result.result!)).toEqual(['Pasta', 'Risotto']);
      expect(result.queryPlanner!.winningPlan.sourceIndexes)
        .toEqual(expect.arrayContaining(['name_1', 'cuisine_1']));
      expect(result.queryPlanner!.winningPlan.hintContributed).toBe(true);
      expect(result.executionStats!.indexEntriesLoaded).toBe(6);
      expect(documentFetches()).toHaveLength(2);
      expect(collectionListRequests()).toHaveLength(0);
    },
  );

  it('serves a reverse natural findOne with one list and one document GET', async () => {
    const recent = await collection.findOne({}, {
      hint: { $natural: -1 },
    });

    expect(recent?.name).toBe('Gyoza');
    expect(documentFetches()).toHaveLength(1);
    expect(listRequests()).toHaveLength(1);
    expect(simulator.getIndexAccessLog()).toEqual([]);
  });

  it('rejects hints that do not identify an existing index', async () => {
    const missingName = collection.find({}).hint('missing_index').toArray();
    const missingPattern = collection.find({})
      .hint({ prepMinutes: -1 })
      .toArray();

    await expect(missingName).rejects.toBeInstanceOf(MongoServerError);
    await expect(missingName).rejects.toMatchObject({ code: 2 });
    await expect(missingPattern).rejects.toBeInstanceOf(MongoServerError);
    await expect(missingPattern).rejects.toMatchObject({ code: 2 });
  });

  it('rejects invalid hint shapes during execution', async () => {
    const badDirection = collection.find({})
      .hint({ $natural: 0 } as any)
      .toArray();
    const array = collection.find({}, { hint: [] as any }).toArray();

    await expect(badDirection).rejects.toMatchObject({ code: 2 });
    await expect(array).rejects.toMatchObject({ code: 2 });
  });

  it('treats null and empty hints as inert', async () => {
    const nullResult = await collection.find(
      { cuisine: 'Italian' },
      { hint: null, explain: 'queryPlanner' },
    );
    const emptyResult = await collection.find(
      { cuisine: 'Italian' },
      { hint: {}, explain: 'queryPlanner' },
    );

    expect(nullResult.queryPlanner!.winningPlan.indexName).toBe('cuisine_1');
    expect(emptyResult.queryPlanner!.winningPlan.indexName).toBe('cuisine_1');
    expect(nullResult.queryPlanner!.winningPlan.hintedIndex).toBeUndefined();
  });

  it('rejects changing a hint after cursor initialization', async () => {
    const cursor = collection.find({});
    await cursor.next();

    expect(() => cursor.hint('prepMinutes_1')).toThrow('Cursor is already initialized');
  });
});
