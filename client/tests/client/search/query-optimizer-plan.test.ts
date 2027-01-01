import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { CollectingExplainSink } from '../../../src/client/explain';
import type { SengoCollection } from '../../../src/client/collection';
import { matchesDocument } from '../../../src/client/search/queryFilter';
import { sort } from '../../../src/util/sort';
import type { FindOptions } from '../../../src/client/search/types';
import type { WithId } from '../../../src/types';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type FixtureDocument = {
  _id?: string;
  status: string;
  region: string;
  age: number;
  priority: number;
  tags: string[];
  score?: number | null;
};

type RequestMetrics = {
  documentGets: number;
  indexReads: number;
  listReads: number;
  getObjects: number;
  headObjects: number;
  collectionGets: number;
  collectionHeads: number;
  indexGets: number;
  indexHeads: number;
  collectionLists: number;
  indexLists: number;
};

type Scenario = {
  name: string;
  filter: Record<string, any>;
  options?: FindOptions;
  maxDocumentGets: number;
  maxIndexReads: number;
  allowScan?: boolean;
};

const SEED = 0x5e60;
const DOCUMENT_COUNT = 240;
const reportTotals: RequestMetrics = {
  documentGets: 0,
  indexReads: 0,
  listReads: 0,
  getObjects: 0,
  headObjects: 0,
  collectionGets: 0,
  collectionHeads: 0,
  indexGets: 0,
  indexHeads: 0,
  collectionLists: 0,
  indexLists: 0,
};

function randomSequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function fixtureDocuments(): WithId<FixtureDocument>[] {
  const random = randomSequence(SEED);
  const statuses = ['active', 'pending', 'closed', 'archived'];
  const regions = ['north', 'south', 'east', 'west', 'central'];
  return Array.from({ length: DOCUMENT_COUNT }, (_, index) => {
    const status = statuses[index % statuses.length];
    const region = regions[Math.floor(index / statuses.length) % regions.length];
    const ageBase = regions.indexOf(region) * 8;
    const score = index % 12 === 0
      ? null
      : index % 7 === 0
        ? undefined
        : index % 5;
    return {
      _id: `doc-${String(index).padStart(4, '0')}`,
      status,
      region,
      age: ageBase + 18 + Math.floor(random() * 35),
      priority: (index * 17 + Math.floor(random() * 11)) % 100,
      tags: index % 3 === 0 ? ['hot', 'work'] : index % 3 === 1 ? ['work'] : ['cold'],
      ...(score === undefined ? {} : { score }),
    };
  });
}

describe('query optimizer S3 scenario contract', () => {
  let client: SengoClient;
  let collection: SengoCollection<FixtureDocument>;
  let simulator: S3BucketSimulator;
  let requests: { name: string; prefix: string | undefined }[];
  let documents: WithId<FixtureDocument>[];
  let activeRequests = 0;
  let requestDelayMs = 0;

  beforeEach(async () => {
    requestDelayMs = 0;
    client = new SengoClient();
    simulator = new S3BucketSimulator();
    requests = [];
    collection = client.db('s3').collection<FixtureDocument>('optimizer-fixture');
    (collection.store as any).s3 = {
      send: async (command: any) => {
        requests.push({
          name: command.constructor.name,
          prefix: command.input?.Prefix,
        });
        activeRequests++;
        try {
          if (requestDelayMs > 0) {
            await new Promise(resolve => setTimeout(resolve, requestDelayMs));
          }
          return await simulator.handleCommand(command);
        } finally {
          activeRequests--;
        }
      },
    };
    documents = fixtureDocuments();
    await collection.insertMany(documents);
    await collection.createIndex({ status: 1 });
    await collection.createIndex({ region: 1 });
    await collection.createIndex({ age: 1 });
    await collection.createIndex({ tags: 1 });
    await collection.createIndex({ region: 1, priority: 1 });
    await collection.createIndex({ status: 1, score: 1 });
    clearRequests();
  });

  afterEach(async () => {
    await client.close();
  });

  function clearRequests(): void {
    simulator.clearLogs();
    requests = [];
    requestDelayMs = 0;
    activeRequests = 0;
  }

  function metrics(): RequestMetrics {
    const logs = simulator.getLogs();
    const collectionLogs = logs.filter(log => log.key.includes('/data/'));
    const indexLogs = logs.filter(log => log.key.includes('/indices/'));
    const listRequests = requests.filter(request =>
      request.name === 'ListObjectsV2Command'
    );
    return {
      documentGets: collectionLogs.filter(log => log.command === 'getObject').length,
      indexReads: logs.filter(log =>
        (log.command === 'getObject' || log.command === 'headObject') &&
        log.key.includes('/indices/')
      ).length,
      listReads: listRequests.length,
      getObjects: logs.filter(log => log.command === 'getObject').length,
      headObjects: logs.filter(log => log.command === 'headObject').length,
      collectionGets: collectionLogs.filter(log => log.command === 'getObject').length,
      collectionHeads: collectionLogs.filter(log => log.command === 'headObject').length,
      indexGets: indexLogs.filter(log => log.command === 'getObject').length,
      indexHeads: indexLogs.filter(log => log.command === 'headObject').length,
      collectionLists: listRequests.filter(request =>
        request.prefix?.includes('/data/')
      ).length,
      indexLists: listRequests.filter(request =>
        request.prefix?.includes('/indices/')
      ).length,
    };
  }

  function report(
    name: string,
    requestMetrics: RequestMetrics,
    candidateIds: number,
    matched: number,
  ): void {
    if (!process.env.SENGO_OPTIMIZER_REPORT) return;
    for (const key of Object.keys(requestMetrics) as (keyof RequestMetrics)[]) {
      reportTotals[key] += requestMetrics[key];
    }
    console.log([
      name.replaceAll(' ', '_'),
      `seed=${SEED}`,
      `documentGets=${requestMetrics.documentGets}`,
      `indexReads=${requestMetrics.indexReads}`,
      `listReads=${requestMetrics.listReads}`,
      `getObjects=${requestMetrics.getObjects}`,
      `headObjects=${requestMetrics.headObjects}`,
      `collectionGets=${requestMetrics.collectionGets}`,
      `collectionHeads=${requestMetrics.collectionHeads}`,
      `collectionLists=${requestMetrics.collectionLists}`,
      `indexGets=${requestMetrics.indexGets}`,
      `indexHeads=${requestMetrics.indexHeads}`,
      `indexLists=${requestMetrics.indexLists}`,
      `candidates=${candidateIds}`,
      `matched=${matched}`,
    ].join(' '));
  }

  function expected(
    filter: Record<string, any>,
    options: FindOptions = {},
  ): WithId<FixtureDocument>[] {
    const result = documents.filter(document =>
      matchesDocument(document, filter)
    );
    if (options.sort) sort<WithId<FixtureDocument>>(options.sort)(result);
    const afterSkip = options.skip ? result.slice(options.skip) : result;
    return options.limit !== undefined && options.limit > 0
      ? afterSkip.slice(0, options.limit)
      : afterSkip;
  }

  const scenarios: Scenario[] = [
    {
      name: 'single equality entry',
      filter: { status: 'active' },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$in one index',
      filter: { status: { $in: ['active', 'pending'] } },
      maxDocumentGets: 120,
      maxIndexReads: 4,
    },
    {
      name: 'AND across two indexes',
      filter: { status: 'active', region: 'north' },
      maxDocumentGets: 12,
      maxIndexReads: 2,
    },
    {
      name: 'AND with post-load expression',
      filter: { status: 'active', age: { $mod: [7, 0] } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: 'OR across two indexed branches',
      filter: { $or: [{ status: 'active' }, { region: 'north' }] },
      maxDocumentGets: 96,
      maxIndexReads: 2,
    },
    {
      name: 'OR with one unindexed branch',
      filter: { $or: [{ status: 'active' }, { $expr: { $eq: ['$age', 21] } }] },
      maxDocumentGets: DOCUMENT_COUNT,
      maxIndexReads: 8,
      allowScan: true,
    },
    {
      name: 'compound final-field filter',
      filter: { region: 'north', priority: { $gte: 80 } },
      options: { sort: { priority: 1 }, limit: 3 },
      maxDocumentGets: 3,
      maxIndexReads: 2,
    },
    {
      name: 'sort and limit with residual misses',
      filter: { status: 'active', tags: { $size: 2 } },
      options: { sort: { score: 1 }, limit: 4 },
      maxDocumentGets: 60,
      maxIndexReads: 8,
    },
    {
      name: 'skip after residual verification',
      filter: { status: 'active', age: { $gte: 35 } },
      options: { skip: 3, limit: 5 },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: 'competing index densities',
      filter: { region: 'north', status: 'active' },
      options: { limit: 5 },
      maxDocumentGets: 25,
      maxIndexReads: 2,
    },
    {
      name: 'multikey overlap',
      filter: { tags: { $in: ['hot', 'work'] } },
      options: { limit: 12 },
      maxDocumentGets: 12,
      maxIndexReads: 4,
    },
    {
      name: 'missing and null equivalence',
      filter: { status: 'active', score: { $nin: [1, 2] } },
      options: { sort: { score: 1 }, limit: 8 },
      maxDocumentGets: 8,
      maxIndexReads: 4,
    },
    {
      name: 'presence-sensitive residual',
      filter: { status: 'active', score: { $exists: false } },
      maxDocumentGets: 60,
      maxIndexReads: 4,
    },
  ];

  it.each(scenarios)('$name', async scenario => {
    const result = await collection.find(
      scenario.filter,
      {
        ...scenario.options,
        explain: 'executionStats',
      },
    );
    const actualMetrics = metrics();
    report(
      scenario.name,
      actualMetrics,
      result.executionStats?.candidateIds ?? 0,
      result.result?.length ?? 0,
    );

    const actual = result.result ?? [];
    const wanted = expected(scenario.filter, scenario.options);
    if (scenario.options?.sort) {
      expect(actual.map(document => document._id))
        .toEqual(wanted.map(document => document._id));
    } else if (scenario.options?.limit !== undefined && scenario.options.limit > 0) {
      expect(actual).toHaveLength(wanted.length);
      expect(actual.every(document => matchesDocument(document, scenario.filter)))
        .toBe(true);
      expect(new Set(actual.map(document => document._id)).size).toBe(actual.length);
    } else {
      expect(actual.map(document => document._id).sort())
        .toEqual(wanted.map(document => document._id).sort());
    }
    expect(actualMetrics.documentGets).toBeLessThanOrEqual(scenario.maxDocumentGets);
    expect(actualMetrics.indexReads).toBeLessThanOrEqual(scenario.maxIndexReads);
    expect(result.executionStats?.documentsLoaded)
      .toBe(actualMetrics.documentGets);
    if (!scenario.allowScan) {
      expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    }
  });

  const operatorScenarios: Scenario[] = [
    {
      name: 'direct equality with $and',
      filter: { $and: [{ status: 'active' }, { region: 'north' }] },
      maxDocumentGets: 12,
      maxIndexReads: 2,
    },
    {
      name: '$eq with range',
      filter: { status: { $eq: 'active' }, age: { $gte: 28, $lt: 40 } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$ne with indexed companion',
      filter: { status: 'active', region: { $ne: 'west' } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$gt and $lte window',
      filter: { status: 'active', age: { $gt: 25, $lte: 52 } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$lt and $gte window',
      filter: { region: 'north', priority: { $gte: 20, $lt: 80 } },
      options: { sort: { priority: 1 }, limit: 5 },
      maxDocumentGets: 5,
      maxIndexReads: 2,
    },
    {
      name: '$nin with indexed companion',
      filter: { status: 'active', age: { $nin: [20, 21, 22] } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$regex and $options with indexed companion',
      filter: { status: 'active', region: { $regex: '^(north|south)$', $options: 'i' } },
      maxDocumentGets: 60,
      maxIndexReads: 3,
    },
    {
      name: '$exists with indexed companion',
      filter: { status: 'active', score: { $exists: true } },
      maxDocumentGets: 60,
      maxIndexReads: 4,
    },
    {
      name: '$mod with compound indexed final field',
      filter: { region: 'north', priority: { $mod: [5, 0] } },
      options: { sort: { priority: 1 }, limit: 4 },
      maxDocumentGets: 4,
      maxIndexReads: 2,
    },
    {
      name: '$all with indexed companion',
      filter: { status: 'active', tags: { $all: ['hot', 'work'] } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$size with indexed companion',
      filter: { status: 'active', tags: { $size: 2 } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$elemMatch with indexed companion',
      filter: { status: 'active', tags: { $elemMatch: { $eq: 'work' } } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$type with indexed companion',
      filter: { status: 'active', score: { $type: ['number', 'null'] } },
      maxDocumentGets: 60,
      maxIndexReads: 4,
    },
    {
      name: '$not with indexed companion',
      filter: { status: 'active', age: { $not: { $lt: 30 } } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: 'nested $and and $or',
      filter: {
        $and: [
          { status: 'active' },
          { $or: [{ region: 'north' }, { priority: { $gte: 90 } }] },
        ],
      },
      maxDocumentGets: 60,
      maxIndexReads: 4,
    },
    {
      name: '$nor with indexed companion branches',
      filter: { status: 'active', $nor: [{ region: 'west' }, { age: { $lt: 25 } }] },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
    {
      name: '$expr with indexed companion',
      filter: { status: 'active', $expr: { $gt: ['$age', 35] } },
      maxDocumentGets: 60,
      maxIndexReads: 2,
    },
  ];

  it.each(operatorScenarios)('operator coverage: $name', async scenario => {
    const result = await collection.find(
      scenario.filter,
      {
        ...scenario.options,
        explain: 'executionStats',
      },
    );
    const actualMetrics = metrics();
    report(
      `operator:${scenario.name}`,
      actualMetrics,
      result.executionStats?.candidateIds ?? 0,
      result.result?.length ?? 0,
    );

    const expectedIds = expected(scenario.filter, scenario.options)
      .map(document => document._id);
    const actualIds = result.result?.map(document => document._id) ?? [];
    expect(scenario.options?.sort ? actualIds : [...actualIds].sort())
      .toEqual(scenario.options?.sort ? expectedIds : [...expectedIds].sort());
    expect(actualMetrics.documentGets).toBeLessThanOrEqual(scenario.maxDocumentGets);
    expect(actualMetrics.indexReads).toBeLessThanOrEqual(scenario.maxIndexReads);
    expect(result.executionStats?.documentsLoaded)
      .toBe(actualMetrics.documentGets);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.expressionStats.every((expression: any) =>
      ['exact', 'narrowing', 'none'].includes(expression.indexEffect?.kind) &&
      typeof expression.postLoadVerification === 'boolean'
    )).toBe(true);
  });

  it('repeats core scenarios with identical results and S3 costs', async () => {
    const run = async (scenario: Scenario) => {
      clearRequests();
      const result = await collection.find(
        scenario.filter,
        {
          ...scenario.options,
          explain: 'executionStats',
        },
      );
      return {
        ids: result.result?.map(document => document._id) ?? [],
        candidates: result.executionStats?.candidateIds ?? 0,
        metrics: metrics(),
      };
    };

    for (const scenario of scenarios) {
      const first = await run(scenario);
      const second = await run(scenario);
      expect(second, scenario.name).toEqual(first);
    }
  });

  it('keeps count and distinct on key-only paths when exact', async () => {
    const count = await collection.countDocuments(
      { status: 'active' },
      { explain: 'executionStats' },
    );
    const countMetrics = metrics();
    expect(count.result).toBe(60);
    expect(countMetrics.documentGets).toBe(0);
    expect(count.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'status',
          operator: '$eq',
          indexEffect: {
            kind: 'exact',
            entryKeys: ['active'],
          },
          postLoadVerification: false,
        }),
      ]),
    );
    report(
      'count key-only',
      countMetrics,
      count.executionStats?.candidateIds ?? 0,
      count.result ?? 0,
    );

    clearRequests();
    const values = await collection.distinct('status', { status: 'active' });
    expect(values).toEqual(['active']);
    report('distinct key-only', metrics(), 1, values.length);

  });

  it('loads intersected documents when distinct needs an unindexed field', async () => {
    const filter = { status: 'active', region: 'north' };
    const intersected = expected(filter);
    const wanted = [...new Set(intersected.map(document => document.priority))];

    const values = await collection.distinct('priority', filter);
    const actualMetrics = metrics();

    expect(values).toEqual(wanted);
    expect(actualMetrics.documentGets).toBe(intersected.length);
    expect(actualMetrics.collectionLists).toBe(0);
    expect(actualMetrics.indexLists).toBe(0);
  });

  it('does not treat collision-prone non-unique equality as key-only exact', async () => {
    const numericAge = documents[0].age;
    const expectedIds = documents
      .filter(document => document.age === numericAge)
      .map(document => document._id);

    const count = await collection.countDocuments(
      { age: numericAge },
      { explain: 'executionStats' },
    );
    expect(count.result).toBe(expectedIds.length);
    expect(metrics().documentGets).toBe(expectedIds.length);
    expect(count.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'age',
          operator: '$eq',
          indexEffect: expect.objectContaining({ kind: 'narrowing' }),
          postLoadVerification: true,
        }),
      ]),
    );

    clearRequests();
    await collection.insertOne({
      ...documents[0],
      _id: 'age-string-collision',
      age: String(numericAge),
    } as unknown as FixtureDocument);
    clearRequests();

    const distinct = await collection.distinct('age', { age: numericAge });
    expect(distinct).toEqual([numericAge]);
    expect(metrics().documentGets).toBe(expectedIds.length + 1);
  });

  it('falls back safely for null-bearing $in on non-unique indexes', async () => {
    await collection.createIndex({ score: 1 });
    clearRequests();

    const filter = { score: { $in: [null, 3] } };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(metrics().documentGets).toBe(DOCUMENT_COUNT);
  });

  it('does not restrict $exists candidates with incomplete index values', async () => {
    await collection.createIndex({ score: 1 });

    for (const exists of [true, false]) {
      clearRequests();
      const filter = { score: { $exists: exists } };
      const result = await collection.find(
        filter,
        { explain: 'executionStats' },
      );

      expect(result.result?.map(document => document._id).sort()).toEqual(
        expected(filter).map(document => document._id).sort(),
      );
      expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
      expect(result.executionStats?.expressionStats).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'score',
            operator: '$exists',
            indexEffect: { kind: 'none' },
            postLoadVerification: true,
          }),
        ]),
      );
      expect(metrics().documentGets).toBe(DOCUMENT_COUNT);
    }
  });

  it('keeps selected index context for empty enumerated plans', async () => {
    const result = await collection.find(
      { status: { $regex: '^not-a-status$' } },
      { explain: 'executionStats' },
    );

    expect(result.result).toEqual([]);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.indexName).toBe('status_1');
    expect(result.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'status',
          operator: '$regex',
          appliedAt: 'index',
          indexEffect: {
            kind: 'narrowing',
            entryKeys: [],
          },
          postLoadVerification: true,
        }),
      ]),
    );
  });

  it('separates exact, narrowing, and no candidate contribution', async () => {
    const exact = await collection.find(
      { status: 'active' },
      {
        sort: { region: 1 },
        skip: 3,
        limit: 2,
        projection: { status: 1 },
        explain: 'executionStats',
      },
    );
    expect(exact.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'status',
          operator: '$eq',
          indexEffect: { kind: 'exact', entryKeys: ['active'] },
          postLoadVerification: true,
        }),
      ]),
    );

    clearRequests();
    const narrowing = await collection.find(
      { region: 'north', priority: { $mod: [5, 0] } },
      {
        sort: { priority: 1 },
        explain: 'executionStats',
      },
    );
    expect(narrowing.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'priority',
          operator: '$mod',
          indexEffect: { kind: 'narrowing', entryKeys: ['north'] },
          postLoadVerification: true,
        }),
      ]),
    );

    clearRequests();
    const none = await collection.find(
      { status: { $eq: 'active', $exists: true } },
      { explain: 'executionStats' },
    );
    expect(none.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'status',
          operator: '$eq',
          indexEffect: { kind: 'exact', entryKeys: ['active'] },
        }),
        expect.objectContaining({
          field: 'status',
          operator: '$exists',
          indexEffect: { kind: 'none' },
          postLoadVerification: true,
        }),
      ]),
    );

    clearRequests();
    const presenceSensitive = await collection.find(
      { status: 'active', score: { $eq: null, $exists: true } },
      { sort: { score: 1 }, explain: 'executionStats' },
    );
    expect(presenceSensitive.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'score',
          operator: '$eq',
          indexEffect: expect.objectContaining({ kind: 'exact' }),
        }),
        expect.objectContaining({
          field: 'score',
          operator: '$exists',
          indexEffect: { kind: 'none' },
          postLoadVerification: true,
        }),
      ]),
    );
  });

  it('stops document work when cursor closes', async () => {
    const cursor = collection.find({ status: 'active' });
    await expect(cursor.next()).resolves.toMatchObject({ status: 'active' });
    await cursor.close();
    const afterClose = metrics();
    await Promise.resolve();
    expect(metrics()).toEqual(afterClose);
    expect(afterClose.documentGets).toBeLessThanOrEqual(41);
    report('cursor early close', afterClose, 60, 1);
  });

  it('intersects narrowing index candidates without losing true matches', async () => {
    const trueMatch = documents.find(document =>
      document.status === 'active'
    )!;
    const numericAge = trueMatch.age;
    await collection.insertOne({
      ...trueMatch,
      _id: 'narrowing-collision',
      age: String(numericAge),
    } as unknown as FixtureDocument);
    clearRequests();

    const filter = { status: 'active', age: numericAge };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(result.result).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ _id: 'narrowing-collision' }),
      ]),
    );
    expect(metrics().documentGets).toBeLessThanOrEqual(3);
    expect(metrics().listReads).toBe(0);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'status',
          indexEffect: expect.objectContaining({ kind: 'exact' }),
        }),
        expect.objectContaining({
          field: 'age',
          indexEffect: expect.objectContaining({ kind: 'narrowing' }),
        }),
      ]),
    );
  });

  it('intersects multikey candidates and deduplicates overlapping IDs', async () => {
    const filter = {
      status: 'active',
      tags: { $in: ['hot', 'work'] },
    };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );
    const ids = result.result?.map(document => document._id) ?? [];

    expect(ids.sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(metrics().documentGets).toBe(expected(filter).length);
    expect(metrics().indexReads).toBeLessThanOrEqual(5);
    expect(metrics().listReads).toBe(0);
  });

  it('uses no collection listing or scan for an AND intersection', async () => {
    const filter = { status: 'active', region: 'north' };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );
    const actualMetrics = metrics();

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(actualMetrics.documentGets).toBe(12);
    expect(actualMetrics.collectionLists).toBe(0);
    expect(actualMetrics.collectionGets).toBe(actualMetrics.documentGets);
    expect(result.queryPlanner?.winningPlan.estimate).toEqual(
      expect.objectContaining({
        candidateIds: 48,
        documentGets: 48,
        indexEntryReads: 2,
        listOperations: 0,
      }),
    );
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.indexName).toBe('region_1');
    expect(result.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'status',
          indexEffect: expect.objectContaining({ kind: 'exact' }),
        }),
        expect.objectContaining({
          field: 'region',
          indexEffect: expect.objectContaining({ kind: 'exact' }),
        }),
      ]),
    );
  });

  it('unions all indexed OR branches before loading documents', async () => {
    const filter = { $or: [{ status: 'active' }, { region: 'north' }] };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(metrics().documentGets).toBe(96);
    expect(metrics().indexReads).toBe(2);
    expect(metrics().collectionLists).toBe(0);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.candidateCompositions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'union',
          source: 'indexedBranches',
          branches: 2,
          unrestrictedBranches: 0,
          candidateIds: 96,
          sourceIndexes: expect.arrayContaining(['region_1', 'status_1']),
        }),
      ]),
    );
  });

  it('stops an indexed OR limit-one cursor before consuming the complete union', async () => {
    const cursor = collection.find({
      $or: [{ status: 'active' }, { region: 'north' }],
    }).limit(1);

    await expect(cursor.next()).resolves.toBeDefined();
    expect(metrics().documentGets).toBe(1);
    expect(metrics().indexReads).toBe(1);

    await cursor.close();
    const afterClose = metrics();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(activeRequests).toBe(0);
    expect(metrics()).toEqual(afterClose);
  });

  it('propagates findOne demand into indexed OR plans', async () => {
    const result = await collection.findOne({
      $or: [{ status: 'active' }, { region: 'north' }],
    });

    expect(result).toBeDefined();
    expect(metrics().documentGets).toBe(1);
    expect(metrics().indexReads).toBe(1);
  });

  it('progressively merges exact ordered OR sources', async () => {
    const filter = {
      $or: [
        { region: 'north' },
        { region: 'south' },
      ],
    };
    const cursor = collection.find(filter, {
      sort: { priority: 1 },
      limit: 3,
    });

    const first = await cursor.next();
    expect(first?._id).toBe(expected(
      filter,
      { sort: { priority: 1 }, limit: 3 },
    )[0]._id);
    expect(metrics().documentGets).toBeLessThanOrEqual(3);
    expect(metrics().indexReads).toBe(2);

    await cursor.close();
  });

  it('keeps skipped branch candidates available to the global OR merge', async () => {
    const filter = {
      $or: [
        { region: 'north' },
        { region: 'south', status: 'active' },
      ],
    };
    const candidates = await collection.store.iterateCandidates(filter, {
      sort: { priority: 1 },
      skip: 3,
      limit: 7,
    });
    const candidateIds = new Set<string>();
    for await (const document of candidates) candidateIds.add(document._id);

    expect(expected(filter).every(document => candidateIds.has(document._id)))
      .toBe(true);
    expect(metrics().collectionLists).toBe(0);
    expect(metrics().indexReads).toBeLessThanOrEqual(3);
  });

  it('emits one winning plan for nested logical branches', async () => {
    const winner = vi.spyOn(CollectingExplainSink.prototype, 'onPlanWinner');
    try {
      const filter = {
        $and: [
          { status: 'active' },
          { $or: [{ region: 'north' }, { age: 30 }] },
        ],
      };
      const result = await collection.find(filter, { explain: 'executionStats' });

      expect(result.result?.map(document => document._id).sort()).toEqual(
        expected(filter).map(document => document._id).sort(),
      );
      expect(winner).toHaveBeenCalledTimes(1);
      expect(result.queryPlanner?.winningPlan.stage).toBe('INDEX_LOOKUP');
      expect(metrics().collectionLists).toBe(0);
    } finally {
      winner.mockRestore();
    }
  });

  it('continues exact ordered sources after residual head misses', async () => {
    const filter = {
      $or: [
        { region: 'north', age: { $lt: 25 } },
        { region: 'south', age: { $lt: 25 } },
      ],
    };
    const options = {
      sort: { priority: 1 as const },
      skip: 2,
      limit: 3,
    };
    const cursor = collection.find(filter, options);

    const actual: string[] = [];
    while (actual.length < options.skip + options.limit) {
      const next = await cursor.next();
      if (!next) break;
      actual.push(next._id);
    }
    expect(actual).toEqual(expected(
      filter,
      options,
    ).map(document => document._id));
    expect(new Set(actual).size).toBe(actual.length);
    expect(metrics().documentGets).toBeGreaterThan(
      options.skip + options.limit + 1,
    );
  });

  it('deduplicates exact ordered merge heads before release', async () => {
    const filter = {
      $or: [
        { region: 'north' },
        { region: 'north', priority: { $gte: 0 } },
      ],
    };
    const options = { sort: { priority: 1 as const }, limit: 5 };
    const actual = await collection.find(filter, options).toArray();

    expect(actual.map(document => document._id)).toEqual(
      expected(filter, options).map(document => document._id),
    );
    expect(new Set(actual.map(document => document._id)).size)
      .toBe(actual.length);
  });

  it('bounds unordered top-K memory until the full proof boundary', async () => {
    const cursor = collection.find(
      { status: 'active' },
      { sort: { region: 1 }, limit: 2 },
    );

    await expect(cursor.next()).resolves.toBeDefined();
    expect(metrics().documentGets).toBe(60);
    expect(cursor.bufferedCount()).toBeLessThanOrEqual(2);
  });

  it('does not apply limit before an unordered logical OR sort proof', async () => {
    const filter = {
      $or: [{ status: 'active' }, { region: 'north' }],
    };
    const options = { sort: { age: 1 as const }, limit: 2 };
    const result = await collection.find(filter, options).toArray();

    expect(result.map(document => document._id)).toEqual(
      expected(filter, options).map(document => document._id),
    );
    expect(metrics().documentGets).toBe(96);
  });

  it('propagates limit demand through an indexed AND intersection', async () => {
    const cursor = collection.find({
      status: 'active',
      region: 'north',
    }).limit(1);

    await expect(cursor.next()).resolves.toBeDefined();
    expect(metrics().documentGets).toBe(1);
    expect(metrics().indexReads).toBe(2);
    await cursor.close();
  });

  it('cancels a progressively merged ordered OR without active work', async () => {
    requestDelayMs = 2;
    const cursor = collection.find({
      $or: [
        { region: 'north' },
        { region: 'south' },
      ],
    }, { sort: { priority: 1 }, limit: 5 });

    await expect(cursor.next()).resolves.toBeDefined();
    await cursor.close();
    const afterClose = metrics();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(activeRequests).toBe(0);
    expect(metrics()).toEqual(afterClose);
  });

  it('deduplicates repeated IDs across indexed OR branches', async () => {
    const filter = {
      $or: [
        { status: 'active' },
        { status: 'active' },
        { region: 'north' },
      ],
    };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );
    const ids = result.result?.map(document => document._id) ?? [];

    expect(ids.sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(metrics().documentGets).toBe(96);
    expect(result.executionStats?.candidateCompositions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'union',
          inputCandidateIds: [60, 60, 48],
          candidateIds: 96,
        }),
      ]),
    );
  });

  it('keeps a mixed indexed and unindexed OR unrestricted', async () => {
    const filter = {
      $or: [
        { status: 'active' },
        { $expr: { $eq: ['$age', 21] } },
      ],
    };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(result.executionStats?.scanReason).toContain('unrestricted branch');
    expect(metrics().documentGets).toBe(DOCUMENT_COUNT);
    expect(metrics().indexReads).toBe(0);
    expect(metrics().collectionLists).toBe(1);
    expect(result.executionStats?.candidateCompositions).toEqual([
      expect.objectContaining({
        operation: 'unrestricted',
        source: 'branch',
        unrestrictedBranches: 1,
      }),
    ]);
  });

  it('uses a safe common AND predicate for an unrestricted OR', async () => {
    const filter = {
      status: 'active',
      $or: [
        { region: 'north' },
        { $expr: { $eq: ['$age', 21] } },
      ],
    };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(metrics().documentGets).toBe(60);
    expect(metrics().indexReads).toBe(1);
    expect(metrics().collectionLists).toBe(0);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.candidateCompositions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'intersection',
          source: 'commonPredicate',
          unrestrictedBranches: 1,
          inputCandidateIds: [60],
          candidateIds: 60,
        }),
      ]),
    );
  });

  it('keeps an indexed OR source alongside an AND child OR with no usable index', async () => {
    const filter = {
      $and: [
        {
          $or: [
            { status: 'active' },
            { region: 'north' },
          ],
        },
        {
          $or: [
            { priority: 1 },
            { priority: 2 },
          ],
        },
      ],
    };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );
    const actualMetrics = metrics();
    const wanted = expected(filter);

    expect(result.result?.map(document => document._id).sort()).toEqual(
      wanted.map(document => document._id).sort(),
    );
    expect(result.result).toHaveLength(4);
    expect(actualMetrics).toMatchObject({
      documentGets: 96,
      indexReads: 2,
      collectionGets: 96,
      collectionHeads: 0,
      collectionLists: 0,
      indexGets: 0,
      indexHeads: 2,
      indexLists: 0,
    });
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.candidateIds).toBe(108);
    expect(result.executionStats?.uniqueCandidateIds).toBe(108);
    expect(result.executionStats?.expressionStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: '$or',
          appliedAt: 'index',
        }),
        expect.objectContaining({
          field: '$or',
          appliedAt: 'postLoad',
          indexEffect: { kind: 'none' },
        }),
      ]),
    );
    expect(result.executionStats?.candidateCompositions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'union',
          candidateIds: 96,
        }),
        expect.objectContaining({
          operation: 'intersection',
          source: 'commonPredicate',
          unrestrictedBranches: 1,
          inputCandidateIds: [96],
          candidateIds: 96,
        }),
      ]),
    );
    report(
      'AND indexed OR with unindexed OR',
      actualMetrics,
      result.executionStats?.candidateIds ?? 0,
      result.result?.length ?? 0,
    );
  });

  it('preserves nested AND and OR intersections without false negatives', async () => {
    const filter = {
      $and: [
        { status: 'active' },
        {
          $or: [
            { region: 'north' },
            { status: 'pending' },
          ],
        },
      ],
    };
    const result = await collection.find(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id).sort()).toEqual(
      expected(filter).map(document => document._id).sort(),
    );
    expect(metrics().documentGets).toBe(12);
    expect(metrics().collectionLists).toBe(0);
    expect(result.executionStats?.candidateCompositions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'union',
          candidateIds: 96,
        }),
        expect.objectContaining({
          operation: 'intersection',
          inputCandidateIds: [60, 96],
          candidateIds: 12,
        }),
      ]),
    );
  });

  it('keeps an exact AND intersection on the key-only count path', async () => {
    const filter = { status: 'active', region: 'north' };
    const result = await collection.countDocuments(
      filter,
      { explain: 'executionStats' },
    );

    expect(result.result).toBe(expected(filter).length);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(metrics().documentGets).toBe(0);
    expect(metrics().collectionLists).toBe(0);
  });

  it('drains active index and document work when an AND cursor closes', async () => {
    requestDelayMs = 2;
    const cursor = collection.find({ status: 'active', region: 'north' });

    await expect(cursor.next()).resolves.toMatchObject({
      status: 'active',
      region: 'north',
    });
    await cursor.close();
    const afterClose = metrics();
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(activeRequests).toBe(0);
    expect(metrics()).toEqual(afterClose);
  });

  it('drains active index and document work when an OR cursor closes', async () => {
    requestDelayMs = 2;
    const cursor = collection.find({
      $or: [{ status: 'active' }, { region: 'north' }],
    });

    await expect(cursor.next()).resolves.toBeDefined();
    await cursor.close();
    const afterClose = metrics();
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(activeRequests).toBe(0);
    expect(metrics()).toEqual(afterClose);
  });
});

afterAll(() => {
  if (!process.env.SENGO_OPTIMIZER_REPORT) return;
  console.log([
    'S3_TOTAL',
    `getObjects=${reportTotals.getObjects}`,
    `headObjects=${reportTotals.headObjects}`,
    `listObjects=${reportTotals.listReads}`,
    `collectionGets=${reportTotals.collectionGets}`,
    `collectionHeads=${reportTotals.collectionHeads}`,
    `collectionLists=${reportTotals.collectionLists}`,
    `indexGets=${reportTotals.indexGets}`,
    `indexHeads=${reportTotals.indexHeads}`,
    `indexLists=${reportTotals.indexLists}`,
  ].join(' '));
});

