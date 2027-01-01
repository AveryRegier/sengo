import { describe, expect, it, vi } from 'vitest';
import {
  LogicalCandidateIterator,
  intersectCandidateSets,
  iterateIntersectedCandidateIds,
  iterateUnionCandidateIds,
  mergeOrderedCandidates,
  unionCandidateSets,
} from '../../src/repository/logicalExecution';

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of source) values.push(value);
  return values;
}

describe('logical candidate execution', () => {
  it('intersects and unions candidate sets with deduplication', () => {
    expect([...intersectCandidateSets(
      new Set(['a', 'b', 'c']),
      [new Set(['b', 'c']), new Set(['c'])],
    )]).toEqual(['c']);
    expect([...unionCandidateSets([
      new Set(['a', 'b']),
      new Set(['b', 'c']),
    ])]).toEqual(['a', 'b', 'c']);
  });

  it('iterates intersections and unions lazily', async () => {
    async function* source(values: string[]) {
      yield* values;
    }

    await expect(collect(iterateIntersectedCandidateIds(
      source(['a', 'b', 'c']),
      [new Set(['b', 'c']), new Set(['c'])],
    ))).resolves.toEqual(['c']);
    await expect(collect(iterateUnionCandidateIds([
      source(['a', 'b']),
      source(['b', 'c']),
    ]))).resolves.toEqual(['a', 'b', 'c']);
  });

  it('merges ordered entries and stops at the match limit', async () => {
    const documents = new Map([
      ['a', { _id: 'a', rank: 1 }],
      ['b', { _id: 'b', rank: 2 }],
      ['c', { _id: 'c', rank: 3 }],
    ]);
    const loadDocument = vi.fn(async (id: string) => documents.get(id));

    const result = await mergeOrderedCandidates({
      entries: [['c', 'a'], ['b', 'a']],
      limit: 2,
      loadDocument,
      compare: (left, right) => left.rank - right.rank,
      matches: document => document.rank >= 2,
      getId: document => document._id,
    });

    expect(result.matches.map(document => document._id)).toEqual(['b', 'c']);
    expect(result.examined).toBe(3);
    expect(loadDocument).toHaveBeenCalledTimes(3);
  });

  it('propagates cancellation to logical candidate loaders', async () => {
    let cancelled = false;
    const iterator = new LogicalCandidateIterator(
      signal => (async function* () {
        signal.addEventListener('abort', () => {
          cancelled = true;
        });
        yield 'a';
        await Promise.resolve();
        yield 'b';
      })(),
      id => `key:${id}`,
    );

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: 'key:a',
    });
    await iterator.cancel('limit');
    expect(cancelled).toBe(true);
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
  });
});
