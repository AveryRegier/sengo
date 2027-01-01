import { describe, expect, it, vi } from 'vitest';
import {
  comparePlannerEstimates,
  hintCanSafelyContribute,
  rankPlannerIndexes,
  type PlannerIndex,
} from '../../src/repository/planner/policy';
import { resolvePlannerHint } from '../../src/repository/planner/hints';
import {
  intersectionEstimate,
  leafEstimate,
  unionEstimate,
} from '../../src/repository/planner/estimates';

function index(
  name: string,
  score: number,
  options: {
    canSatisfy?: boolean;
    unique?: boolean;
    completeCoverage?: boolean;
  } = {},
): PlannerIndex {
  return {
    name,
    keys: [{ field: name.replace(/_[^_]+$/, ''), order: 1 }],
    unique: options.unique ?? false,
    canSatisfyQuery: vi.fn(() => options.canSatisfy ?? score > 0),
    hasCompleteDocumentCoverage: vi.fn(() =>
      options.completeCoverage ?? false
    ),
    scoreForQuery: vi.fn(() => score),
  };
}

describe('shared planner policy', () => {
  it('composes source estimates without confusing estimated and actual candidates', () => {
    const first = leafEstimate({
      candidateIds: 8, indexEntryReads: 2, listOperations: 1, indexBytes: 120,
    });
    const second = leafEstimate({
      candidateIds: 5, indexEntryReads: 1, listOperations: 0, indexBytes: 40,
    });
    expect(intersectionEstimate([first, second])).toEqual({
      candidateIds: 5, documentGets: 5,
      indexEntryReads: 3, listOperations: 1, indexBytes: 160,
    });
    expect(unionEstimate([first, second], 10)).toEqual({
      candidateIds: 10, documentGets: 10,
      indexEntryReads: 3, listOperations: 1, indexBytes: 160,
    });

    const unknown = leafEstimate({
      indexEntryReads: 1, listOperations: 0, indexBytes: 0,
    });
    expect(intersectionEstimate([unknown, first]).candidateIds).toBe(8);
    expect(intersectionEstimate([unknown]).candidateIds).toBeUndefined();
    expect(unionEstimate([unknown, first], Infinity).candidateIds).toBe(8);
  });

  it('resolves named, pattern, natural, and built-in id hints', () => {
    const named = index('name_1', 1);
    const indexes = new Map([[named.name, named]]);

    expect(resolvePlannerHint('name_1', indexes).index).toBe(named);
    expect(resolvePlannerHint({ name: 1 }, indexes).index).toBe(named);
    expect(resolvePlannerHint({ $natural: -1 }, new Map()).naturalDirection)
      .toBe(-1);
    expect(resolvePlannerHint('_id_', new Map()).isIdIndex).toBe(true);
    expect(() => resolvePlannerHint('missing', indexes)).toThrow(
      'Hint does not identify an existing index',
    );
  });

  it('prefers exact windows before hinted and estimate-ranked plans', () => {
    const hinted = index('hinted_1', 5);
    const exact = index('exact_1', 10);
    const cheap = index('cheap_1', 5);

    const ranking = rankPlannerIndexes(
      [hinted, exact, cheap],
      {},
      undefined,
      candidate => ({
        documentGets: candidate === cheap ? 1 : 100,
        candidateIds: candidate === cheap ? 1 : 100,
        indexEntryReads: 1,
        listOperations: 0,
        indexBytes: 1,
      }),
      true,
      hinted,
    );

    expect(ranking.winner).toBe(exact);
  });

  it('uses hinted precedence, estimate cost, score, and name tie-breaking', () => {
    const hinted = index('hinted_1', 5);
    const cheaper = index('cheap_1', 5);
    const hintedRanking = rankPlannerIndexes(
      [hinted, cheaper],
      {},
      undefined,
      candidate => ({
        documentGets: candidate === cheaper ? 1 : 100,
        candidateIds: candidate === cheaper ? 1 : 100,
        indexEntryReads: 1,
        listOperations: 0,
        indexBytes: 1,
      }),
      true,
      hinted,
    );
    expect(hintedRanking.winner).toBe(hinted);

    const first = index('a_1', 5);
    const second = index('b_1', 5);
    const tie = rankPlannerIndexes(
      [second, first],
      {},
      undefined,
      () => ({
        documentGets: 2,
        candidateIds: 2,
        indexEntryReads: 1,
        listOperations: 0,
        indexBytes: 1,
      }),
    );
    expect(tie.winner).toBe(first);
  });

  it('compares complete candidate estimates deterministically', () => {
    expect(comparePlannerEstimates(
      {
        documentGets: 2,
        indexEntryReads: 1,
        listOperations: 0,
        indexBytes: 20,
      },
      {
        documentGets: 1,
        indexEntryReads: 3,
        listOperations: 0,
        indexBytes: 1,
      },
    )).toBeGreaterThan(0);
  });

  it('allows safe hinted unique indexes as complete full-source candidates', () => {
    const unique = index('name_1', 0, {
      canSatisfy: false,
      unique: true,
      completeCoverage: true,
    });

    expect(hintCanSafelyContribute(unique, {}, undefined)).toBe(true);
    expect(hintCanSafelyContribute(
      unique,
      {},
      { sort: { name: 1 } },
    )).toBe(true);
    expect(hintCanSafelyContribute(
      unique,
      {},
      { sort: { other: 1 } },
    )).toBe(true);
  });
});
