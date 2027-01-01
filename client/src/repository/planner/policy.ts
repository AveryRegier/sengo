import type { PlanEstimate } from '../../client/explain.js';
import type { ExplainSink } from '../../client/explain.js';
import type { FindOptions } from '../../client/search/types.js';
import type { NormalizedIndexKeyRecord } from '../index.js';

export type PlannerIndex = {
  name: string;
  keys: NormalizedIndexKeyRecord[];
  unique: boolean;
  canSatisfyQuery(query: Record<string, any>): boolean;
  hasCompleteDocumentCoverage(): boolean;
  scoreForQuery(
    query: Record<string, any>,
    options?: FindOptions,
    sink?: ExplainSink,
    allowSortOnly?: boolean,
  ): number;
};

export type PlannerEstimate = PlanEstimate & {
  candidateIds?: number;
};

export type RankedPlannerIndex<TIndex extends PlannerIndex> = {
  index: TIndex;
  score: number;
  estimate?: PlannerEstimate;
  exactWindow: boolean;
  hinted: boolean;
};

export function hintCanSafelyContribute(
  index: PlannerIndex,
  query: Readonly<Record<string, any>>,
  options?: FindOptions,
): boolean {
  if (index.canSatisfyQuery(query as Record<string, any>)) return true;
  void options;
  return index.unique && index.hasCompleteDocumentCoverage();
}

export function isExactWindowScore(score: number): boolean {
  return score >= 10;
}

export function comparePlannerEstimates(
  left: PlannerEstimate,
  right: PlannerEstimate,
): number {
  const leftDocuments = left.documentGets ??
    left.candidateIds ??
    Number.POSITIVE_INFINITY;
  const rightDocuments = right.documentGets ??
    right.candidateIds ??
    Number.POSITIVE_INFINITY;
  if (leftDocuments !== rightDocuments) {
    return leftDocuments - rightDocuments;
  }
  if ((left.indexEntryReads ?? 0) !== (right.indexEntryReads ?? 0)) {
    return (left.indexEntryReads ?? 0) - (right.indexEntryReads ?? 0);
  }
  if ((left.listOperations ?? 0) !== (right.listOperations ?? 0)) {
    return (left.listOperations ?? 0) - (right.listOperations ?? 0);
  }
  return (left.indexBytes ?? 0) - (right.indexBytes ?? 0);
}

export function comparePlannerIndexNames(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function rankPlannerIndexes<TIndex extends PlannerIndex>(
  indexes: Iterable<TIndex>,
  query: Record<string, any>,
  options: FindOptions | undefined,
  estimate: (index: TIndex, query: Record<string, any>) =>
    PlannerEstimate | undefined,
  allowSortOnly = true,
  hintedIndex?: TIndex,
  sink?: ExplainSink,
): {
  candidates: RankedPlannerIndex<TIndex>[];
  eligible: RankedPlannerIndex<TIndex>[];
  winner?: TIndex;
  allStatsAvailable: boolean;
} {
  const candidates = [...indexes].map(index => {
    const score = index.scoreForQuery(
      query,
      options,
      sink,
      allowSortOnly,
    );
    return {
      index,
      score,
      estimate: score > 0 ? estimate(index, query) : undefined,
      exactWindow: isExactWindowScore(score),
      hinted: index === hintedIndex,
    };
  });
  const eligible = candidates.filter(candidate => candidate.score > 0);
  const allStatsAvailable = eligible.length > 1 &&
    eligible.every(candidate =>
      Number.isFinite(
        candidate.estimate?.documentGets ??
        candidate.estimate?.candidateIds ??
        Number.NaN,
      )
    );

  eligible.sort((left, right) => {
    if (left.exactWindow !== right.exactWindow) {
      return left.exactWindow ? -1 : 1;
    }
    if (left.hinted !== right.hinted) return left.hinted ? -1 : 1;
    if (allStatsAvailable) {
      const difference = comparePlannerEstimates(
        left.estimate!,
        right.estimate!,
      );
      if (difference !== 0) return difference;
    }
    if (left.score !== right.score) return right.score - left.score;
    return comparePlannerIndexNames(left.index.name, right.index.name);
  });

  return {
    candidates,
    eligible,
    winner: eligible[0]?.index,
    allStatsAvailable,
  };
}
