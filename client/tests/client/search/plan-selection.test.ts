import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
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

  function replaceMetadata(
    indexName: string,
    change: (metadata: Record<string, any>) => void,
  ): void {
    const key = `ranked-plans/indices/${indexName}.json`;
    const metadata = JSON.parse(simulator.dump()[key]);
    change(metadata);
    simulator.putObject(key, JSON.stringify(metadata));
  }

  function coldCollection(): SengoCollection<RankedDocument> {
    const client = new SengoClient();
    const cold = client.db('s3').collection<RankedDocument>('ranked-plans');
    (cold.store as any).s3 = {
      send: (command: any) => simulator.handleCommand(command),
    };
    return cold;
  }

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
