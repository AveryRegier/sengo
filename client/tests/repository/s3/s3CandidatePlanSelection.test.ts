import { describe, expect, it, vi } from 'vitest';
import type { S3CollectionIndex } from '../../../src/repository/s3/s3CollectionIndex';
import {
  createS3ImmutablePlanContext,
  S3CandidateQueryComposer,
} from '../../../src/repository/s3/s3CandidatePlanSelection';
import {
  rankPlannerIndexes,
} from '../../../src/repository/planner/policy';

function index(name: string, score: number): S3CollectionIndex {
  return {
    name,
    keys: [{ field: name.replace(/_[^_]+$/, ''), order: 1 }],
    scoreForQuery: vi.fn(() => score),
  } as unknown as S3CollectionIndex;
}

describe('S3 candidate plan selection boundaries', () => {
  it('snapshots hint and sort without freezing caller-owned objects', () => {
    const hint = { status: 1 };
    const sort: { priority: 1 | -1 } = { priority: 1 };
    const availableIndex = index('status_1', 1);
    availableIndex.stats = {
      version: 1,
      collectionDocumentCount: 10,
      indexedDocumentCount: 10,
      membershipCount: 10,
      entryCount: 2,
      totalEntryBytes: 100,
    };
    const indexes = [availableIndex];
    const context = createS3ImmutablePlanContext({
      query: { status: 'active' },
      normalizedHint: hint,
      findOptions: { sort, skip: 2, limit: 3 },
      availableIndexes: indexes,
    });

    hint.status = -1;
    sort.priority = -1;
    indexes.length = 0;
    availableIndex.stats.membershipCount = 20;
    expect(context.normalizedHint).toEqual({ status: 1 });
    expect(context.window).toEqual({ sort: { priority: 1 }, skip: 2, limit: 3 });
    expect(context.availableIndexes).toEqual([availableIndex]);
    expect(context.indexStats(availableIndex)?.membershipCount).toBe(10);
    expect(Object.isFrozen(hint)).toBe(false);
    expect(Object.isFrozen(sort)).toBe(false);
    expect(Object.isFrozen(availableIndex)).toBe(false);
    expect(Object.isFrozen(context)).toBe(true);
    expect(Object.isFrozen(context.window.sort)).toBe(true);
  });
  it('ranks exact windows before hints and otherwise ranks by estimate', () => {
    const hinted = index('hinted_1', 5);
    const exact = index('exact_1', 10);
    const cheaper = index('cheap_1', 5);
    const ranking = rankPlannerIndexes(
      [hinted, exact, cheaper],
      {},
      undefined,
      candidate => ({
        candidateIds: candidate === cheaper ? 1 : 100,
        documentGets: candidate === cheaper ? 1 : 100,
        indexEntryReads: 1,
        listOperations: 0,
        indexBytes: 1,
      }),
      true,
      hinted,
    );

    expect(ranking.winner).toBe(exact);

    const withoutExact = rankPlannerIndexes(
      [hinted, cheaper],
      {},
      undefined,
      candidate => ({
        documentGets: candidate === cheaper ? 1 : 100,
        indexEntryReads: 1,
        listOperations: 0,
        indexBytes: 1,
      }),
      true,
      hinted,
    );
    expect(withoutExact.winner).toBe(hinted);
  });

  it('composes AND restrictions without accepting an unrestricted OR', () => {
    const safe = index('safe_1', 1);
    const contexts: unknown[] = [];
    const composer = new S3CandidateQueryComposer(
      (query, _options, _sink, _allowSortOnly, _hint, context) => {
        contexts.push(context);
        return Object.prototype.hasOwnProperty.call(query, 'safe')
          ? safe
          : undefined;
      },
      async query => ({
        analysis: {
          original: query,
          indexQuery: query,
        } as any,
        kind: 'indexLookup',
        index: safe,
      }),
    );
    const tree = composer.build({
      $and: [
        { safe: 1 },
        { $or: [{ safe: 2 }, { unsafe: 3 }] },
      ],
    });
    const context = createS3ImmutablePlanContext({
      query: {},
      availableIndexes: [safe],
    });
    const classified = composer.classify(tree, context);

    expect(contexts).toEqual([context, context, context]);
    expect(classified).toEqual({
      kind: 'and',
      children: [
        { kind: 'source', query: { safe: 1 } },
        {
          kind: 'unrestricted',
          reason: 'OR branch has no candidate source',
        },
      ],
    });
  });
});
