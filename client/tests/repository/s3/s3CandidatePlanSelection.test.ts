import { describe, expect, it, vi } from 'vitest';
import type { S3CollectionIndex } from '../../../src/repository/s3/s3CollectionIndex';
import {
  rankCandidateIndexes,
  resolvePlanHint,
  S3CandidateQueryComposer,
} from '../../../src/repository/s3/s3CandidatePlanSelection';

function index(name: string, score: number): S3CollectionIndex {
  return {
    name,
    keys: [{ field: name.replace(/_[^_]+$/, ''), order: 1 }],
    scoreForQuery: vi.fn(() => score),
  } as unknown as S3CollectionIndex;
}

describe('S3 candidate plan selection boundaries', () => {
  it('validates and resolves named, pattern, natural, and id hints', () => {
    const named = index('name_1', 1);
    const indexes = new Map([[named.name, named]]);

    expect(resolvePlanHint('name_1', indexes).index).toBe(named);
    expect(resolvePlanHint({ name: 1 }, indexes).index).toBe(named);
    expect(resolvePlanHint({ $natural: -1 }, new Map()).naturalDirection)
      .toBe(-1);
    expect(resolvePlanHint('_id_', new Map()).isIdIndex).toBe(true);
    expect(() => resolvePlanHint('missing', indexes)).toThrow(
      'Hint does not identify an existing index',
    );
  });

  it('ranks exact windows before hints and otherwise ranks by estimate', () => {
    const hinted = index('hinted_1', 5);
    const exact = index('exact_1', 10);
    const cheaper = index('cheap_1', 5);
    const ranking = rankCandidateIndexes(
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

    const withoutExact = rankCandidateIndexes(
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
    const composer = new S3CandidateQueryComposer(
      query => Object.prototype.hasOwnProperty.call(query, 'safe')
        ? safe
        : undefined,
      () => false,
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
    const classified = composer.classify(tree);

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
