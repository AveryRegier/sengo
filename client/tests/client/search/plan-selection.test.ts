import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { S3CollectionIndex } from '../../../src/repository/s3/s3CollectionIndex';
import type { WithId } from '../../../src/types';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type RankedDocument = {
  kind: string;
  score: number;
  name: string;
};

describe('persisted statistics plan selection', () => {
  let simulator: S3BucketSimulator;
  let collection: SengoCollection<RankedDocument>;
  const documents: WithId<RankedDocument>[] = [
    { _id: 'a1', kind: 'a', score: 1, name: 'one' },
    { _id: 'a2', kind: 'a', score: 2, name: 'two' },
    { _id: 'a3', kind: 'a', score: 3, name: 'three' },
    { _id: 'a4', kind: 'a', score: 4, name: 'four' },
    { _id: 'b1', kind: 'b', score: 1, name: 'five' },
    { _id: 'b2', kind: 'b', score: 2, name: 'six' },
  ];

  beforeEach(async () => {
    simulator = new S3BucketSimulator();
    const client = new SengoClient();
    collection = client.db('s3').collection<RankedDocument>('ranked-plans');
    (collection.store as any).s3 = {
      send: (command: any) => simulator.handleCommand(command),
    };
    await collection.insertMany(documents);
    await collection.createIndex({ kind: 1 });
    await collection.createIndex({ kind: 1, score: -1 });
    simulator.clearLogs();
  });

  function metadata(indexName: string): Record<string, any> {
    const key = `ranked-plans/indices/${indexName}.json`;
    return JSON.parse(simulator.dump()[key]);
  }

  function replaceMetadata(
    indexName: string,
    change: (indexMetadata: Record<string, any>) => void,
  ): void {
    const key = `ranked-plans/indices/${indexName}.json`;
    const indexMetadata = metadata(indexName);
    change(indexMetadata);
    simulator.putObject(key, JSON.stringify(indexMetadata));
  }

  function coldCollection(): SengoCollection<RankedDocument> {
    const client = new SengoClient();
    const cold = client.db('s3').collection<RankedDocument>('ranked-plans');
    (cold.store as any).s3 = {
      send: (command: any) => simulator.handleCommand(command),
    };
    return cold;
  }

  function documentGets(): number {
    return simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/')
    ).length;
  }

  function collectionLists(): number {
    return simulator.getLogs().filter(log =>
      log.command === 'listObjectsV2' && log.key.includes('/data/')
    ).length;
  }

  it('uses the same statistics for ranking and explain after live stats change', async () => {
    const index = (await collection.store.getIndexes()).get('kind_1');
    expect(index).toBeInstanceOf(S3CollectionIndex);
    if (!(index instanceof S3CollectionIndex) || !index.stats) {
      throw new Error('Expected kind_1 with persisted statistics');
    }
    const liveStats = index.stats;
    const originalStats = { ...liveStats };
    const originalFindKeys = index.findKeysForQueryAsync.bind(index);
    const findKeys = vi.spyOn(index, 'findKeysForQueryAsync')
      .mockImplementation(async (...args) => {
        liveStats.membershipCount = 600;
        return originalFindKeys(...args);
      });

    try {
      const result = await collection.find(
        { kind: 'a' },
        { hint: 'kind_1', explain: 'executionStats' },
      );
      expect(result.result?.map(document => document._id).sort())
        .toEqual(['a1', 'a2', 'a3', 'a4']);
      expect(result.queryPlanner!.winningPlan.stats).toEqual(originalStats);
      expect(result.queryPlanner!.winningPlan.estimate?.documentGets)
        .toBe(originalStats.membershipCount / originalStats.entryCount);
      expect(result.executionStats!.estimated.documentGets)
        .toBe(originalStats.membershipCount / originalStats.entryCount);
      expect(documentGets()).toBe(4);
      expect(collectionLists()).toBe(0);
    } finally {
      index.stats = originalStats;
      findKeys.mockRestore();
    }
  });

  it('measurably selects sparse stats over a dense alternative', async () => {
    replaceMetadata('kind_1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 6,
      };
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 2,
      };
    });
    const denseIndexBytes =
      metadata('kind_1').stats.totalEntryBytes / 2;
    const sparseIndexBytes =
      metadata('kind_1_score_-1').stats.totalEntryBytes / 2;
    simulator.clearLogs();

    const sparse = await coldCollection().find(
      { kind: 'a', score: 2 },
      { sort: { name: 1 }, explain: 'executionStats' },
    );
    const sparseDocumentGets = documentGets();

    expect(sparse.result).toEqual([
      expect.objectContaining({ name: 'two' }),
    ]);
    expect(sparse.queryPlanner!.winningPlan.indexName)
      .toBe('kind_1_score_-1');
    expect(sparse.queryPlanner!.winningPlan.sourceIndexes)
      .toEqual(['kind_1_score_-1']);
    expect(sparse.queryPlanner!.winningPlan.estimate).toEqual({
      candidateIds: 1,
      documentGets: 1,
      indexEntryReads: 1,
      listOperations: 0,
      indexBytes: sparseIndexBytes,
    });
    expect(sparse.executionStats!.actual.documentGets).toBe(1);
    expect(sparseDocumentGets).toBe(1);

    simulator.clearLogs();
    const dense = await coldCollection().find(
      { kind: 'a', score: 2 },
      {
        hint: 'kind_1',
        sort: { name: 1 },
        explain: 'executionStats',
      },
    );
    const denseDocumentGets = documentGets();

    expect(dense.result).toEqual([
      expect.objectContaining({ name: 'two' }),
    ]);
    expect(dense.queryPlanner!.winningPlan.indexName).toBe('kind_1');
    expect(dense.queryPlanner!.winningPlan.sourceIndexes).toEqual(['kind_1']);
    expect(dense.queryPlanner!.winningPlan.estimate).toEqual({
      candidateIds: 3,
      documentGets: 3,
      indexEntryReads: 1,
      listOperations: 0,
      indexBytes: denseIndexBytes,
    });
    expect(dense.executionStats!.actual.documentGets).toBe(4);
    expect(denseDocumentGets).toBe(4);
    expect(denseDocumentGets - sparseDocumentGets).toBe(3);
  });

  it('preserves indexed correctness when ranking stats are stale or absent', async () => {
    replaceMetadata('kind_1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 2,
      };
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 100,
      };
    });
    simulator.clearLogs();

    const stale = await coldCollection().find(
      { kind: 'a', score: 2 },
      { sort: { name: 1 }, explain: 'executionStats' },
    );

    expect(stale.queryPlanner!.winningPlan.stage).toBe('INDEX_LOOKUP');
    expect(stale.queryPlanner!.winningPlan.indexName).toBe('kind_1');
    expect(stale.result?.map(document => document.name)).toEqual(['two']);
    expect(stale.executionStats!.actual.documentGets).toBe(4);
    expect(documentGets()).toBe(4);
    expect(collectionLists()).toBe(0);

    replaceMetadata('kind_1', metadata => {
      delete metadata.stats;
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      delete metadata.stats;
    });
    simulator.clearLogs();

    const missing = await coldCollection().find(
      { kind: 'a', score: 2 },
      { sort: { name: 1 }, explain: 'executionStats' },
    );

    expect(missing.queryPlanner!.winningPlan.stage).toBe('INDEX_LOOKUP');
    expect(missing.queryPlanner!.winningPlan.indexName).toBe('kind_1');
    expect(missing.result?.map(document => document.name)).toEqual(['two']);
    expect(missing.executionStats!.estimated.documentGets).toBeUndefined();
    expect(documentGets()).toBe(4);
    expect(collectionLists()).toBe(0);
  });

  it('uses persisted statistics to rank competing safe indexes', async () => {
    replaceMetadata('kind_1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 100,
      };
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 2,
      };
    });

    const result = await coldCollection().find(
      { kind: 'a' },
      { explain: 'allPlansExecution' },
    );

    expect(result.queryPlanner!.winningPlan.indexName)
      .toBe('kind_1_score_-1');
    expect(result.result).toHaveLength(4);
    expect(result.queryPlanner!.winningPlan.estimate?.documentGets).toBe(1);
  });

  it('keeps legacy metadata without statistics usable', async () => {
    replaceMetadata('kind_1', metadata => {
      delete metadata.stats;
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      delete metadata.stats;
    });

    const result = await coldCollection().find(
      { kind: 'a' },
      { explain: 'executionStats' },
    );

    expect(result.result).toHaveLength(4);
    expect(result.executionStats!.stage).toBe('INDEX_LOOKUP');
    expect(result.queryPlanner!.winningPlan.stats).toBeUndefined();
    expect(result.executionStats!.estimated.documentGets).toBeUndefined();
  });

  it('keeps an intersection correct when its source statistics are absent', async () => {
    await collection.createIndex({ name: 1 });
    for (const indexName of ['kind_1', 'kind_1_score_-1', 'name_1']) {
      replaceMetadata(indexName, metadata => {
        delete metadata.stats;
      });
    }
    simulator.clearLogs();

    const result = await coldCollection().find(
      { kind: 'a', name: 'two' },
      { explain: 'executionStats' },
    );

    expect(result.result?.map(document => document._id)).toEqual(['a2']);
    expect(result.queryPlanner!.winningPlan.sourceIndexes).toHaveLength(2);
    expect(result.queryPlanner!.winningPlan.estimate).toMatchObject({
      candidateIds: undefined,
      documentGets: undefined,
      indexEntryReads: 2,
      listOperations: 0,
      indexBytes: 0,
    });
    expect(documentGets()).toBe(1);
    expect(collectionLists()).toBe(0);
    expect(simulator.getLogs().filter(log =>
      (log.command === 'getObject' || log.command === 'headObject') &&
      log.key.includes('/indices/')
    ).length).toBeLessThanOrEqual(5);
  });

  it('does not let stale estimates remove true matches', async () => {
    replaceMetadata('kind_1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 1,
        membershipCount: 1,
      };
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 100,
        membershipCount: 10_000,
      };
    });

    const result = await coldCollection().find(
      { kind: 'a' },
      { explain: 'executionStats' },
    );

    expect(result.queryPlanner!.winningPlan.indexName).toBe('kind_1');
    expect(result.result?.map(document => document.name).sort()).toEqual([
      'four',
      'one',
      'three',
      'two',
    ]);
    expect(result.executionStats!.actual.documentGets).toBe(4);
  });

  it('reports estimated and actual source counters separately', async () => {
    const result = await collection.find(
      { kind: 'a' },
      { explain: 'executionStats' },
    );

    expect(result.queryPlanner!.winningPlan.estimate).toEqual(
      expect.objectContaining({
        documentGets: expect.any(Number),
        indexEntryReads: 1,
        indexBytes: expect.any(Number),
      }),
    );
    expect(result.queryPlanner!.winningPlan.actual).toEqual({
      loadedIdCount: 4,
      indexEntryReads: 1,
      documentGets: 4,
    });
    expect(result.executionStats!.estimated.documentGets)
      .toBe(result.queryPlanner!.winningPlan.estimate!.documentGets);
    expect(result.executionStats!.actual).toEqual({
      candidateIds: 4,
      documentGets: 4,
      indexEntryReads: 1,
    });
  });

  it('uses index-name tie-breaking deterministically', async () => {
    replaceMetadata('kind_1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 6,
      };
    });
    replaceMetadata('kind_1_score_-1', metadata => {
      metadata.stats = {
        ...metadata.stats,
        entryCount: 2,
        membershipCount: 6,
      };
    });
    const repeated = [];

    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await coldCollection().find(
        { kind: 'a' },
        { explain: 'queryPlanner' },
      );
      repeated.push(result.queryPlanner!.winningPlan.indexName);
    }

    expect(repeated).toEqual(['kind_1', 'kind_1', 'kind_1']);
  });
});
