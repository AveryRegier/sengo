import type { ExplainSink, PlanEstimate } from '../../client/explain.js';
import {
  isIdIndexHint,
  naturalHintDirection,
  normalizeIndexHint,
  resolveIndexHint,
} from '../../client/search/hint.js';
import { QueryOptimizer } from '../../client/search/queryOptimizer.js';
import type { FindOptions, Hint } from '../../client/search/types.js';
import type { CandidateReadOptions } from '../index.js';
import { S3CollectionIndex } from './s3CollectionIndex.js';

export type S3CandidatePlan<T> = {
  analysis: ReturnType<typeof QueryOptimizer.analyze>;
  kind: 'idLookup' | 'indexLookup' | 'scan';
  keys?: string[];
  index?: S3CollectionIndex;
  indexKeyValues?: string[];
  candidates?: Awaited<ReturnType<S3CollectionIndex['findCandidatesForKeys']>>;
  prepared?: ReturnType<S3CollectionIndex['prepareCandidates']>;
  candidateIds?: string[];
  candidateLimit?: number;
  canSkipCandidates?: boolean;
  candidateSkip?: number;
  canUseKeysAsResult?: boolean;
  empty?: boolean;
  streamIndexCandidates?: boolean;
  intersectionSources?: S3AndCandidateSource[];
  logicalSources?: S3ExecutableCandidateTree<T>;
  scanDirection?: 1 | -1;
  indexName?: string;
  sourceIndexes?: string[];
  estimate?: PlanEstimate;
  hintedIndex?: string;
  hintContributed?: boolean;
  hintReason?: string;
};

export type S3AndCandidateSource = {
  index: S3CollectionIndex;
  keys: string[];
  estimate: number;
  predicates: Record<string, unknown>;
  effectContext: import('../../client/search/expr/predicate/operator').SelectedIndexEffectContext;
};

export type S3CandidateQueryTree =
  | { kind: 'source'; query: Record<string, any> }
  | { kind: 'and' | 'or'; children: S3CandidateQueryTree[] }
  | { kind: 'unrestricted'; reason: string };

export type S3ExecutableCandidateTree<T> =
  | { kind: 'source'; plan: S3CandidatePlan<T> }
  | {
      kind: 'and' | 'or';
      children: S3ExecutableCandidateTree<T>[];
      branches: number;
      unrestrictedBranches: number;
    };

export type S3ResolvedPlanHint = {
  normalized?: Hint;
  naturalDirection?: 1 | -1;
  isIdIndex: boolean;
  index?: S3CollectionIndex;
};

export function resolvePlanHint(
  hint: Hint | undefined,
  indexes: ReadonlyMap<string, S3CollectionIndex>,
): S3ResolvedPlanHint {
  const normalized = normalizeIndexHint(hint);
  const naturalDirection = naturalHintDirection(normalized);
  const isIdIndex = isIdIndexHint(normalized);
  return {
    normalized,
    naturalDirection,
    isIdIndex,
    index: normalized !== undefined && !naturalDirection && !isIdIndex
      ? resolveIndexHint(normalized, indexes)
      : undefined,
  };
}

type RankedIndex = {
  index: S3CollectionIndex;
  score: number;
  estimate?: PlanEstimate;
  exactWindow: boolean;
  hinted: boolean;
};

export function rankCandidateIndexes(
  indexes: Iterable<S3CollectionIndex>,
  query: Record<string, any>,
  options: FindOptions | undefined,
  estimate: (index: S3CollectionIndex, query: Record<string, any>) =>
    PlanEstimate | undefined,
  allowSortOnly = true,
  hintedIndex?: S3CollectionIndex,
): {
  candidates: RankedIndex[];
  eligible: RankedIndex[];
  winner?: S3CollectionIndex;
  allStatsAvailable: boolean;
} {
  const candidates = [...indexes].map(index => {
    const score = index.scoreForQuery(
      query,
      options,
      undefined,
      allowSortOnly,
    );
    return {
      index,
      score,
      estimate: estimate(index, query),
      exactWindow: score >= 10,
      hinted: index === hintedIndex,
    };
  });
  const eligible = candidates.filter(candidate => candidate.score > 0);
  const allStatsAvailable = eligible.length > 1 &&
    eligible.every(candidate =>
      candidate.estimate?.documentGets !== undefined
    );
  eligible.sort((left, right) => {
    if (left.exactWindow !== right.exactWindow) {
      return left.exactWindow ? -1 : 1;
    }
    if (left.hinted !== right.hinted) return left.hinted ? -1 : 1;
    if (allStatsAvailable) {
      const difference = comparePlanEstimates(
        left.estimate!,
        right.estimate!,
      );
      if (difference !== 0) return difference;
    }
    if (left.score !== right.score) return right.score - left.score;
    return compareIndexNames(left.index.name, right.index.name);
  });
  return {
    candidates,
    eligible,
    winner: eligible[0]?.index,
    allStatsAvailable,
  };
}

export function comparePlanEstimates(
  left: PlanEstimate,
  right: PlanEstimate,
): number {
  const leftDocuments = left.documentGets ?? Number.POSITIVE_INFINITY;
  const rightDocuments = right.documentGets ?? Number.POSITIVE_INFINITY;
  if (leftDocuments !== rightDocuments) {
    return leftDocuments - rightDocuments;
  }
  if (left.indexEntryReads !== right.indexEntryReads) {
    return left.indexEntryReads - right.indexEntryReads;
  }
  if (left.listOperations !== right.listOperations) {
    return left.listOperations - right.listOperations;
  }
  return left.indexBytes - right.indexBytes;
}

export function compareIndexNames(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export class S3CandidateQueryComposer<T> {
  constructor(
    private readonly findBestIndex: (
      query: Record<string, any>,
      options?: FindOptions,
      sink?: ExplainSink,
      allowSortOnly?: boolean,
      hintedIndex?: S3CollectionIndex,
    ) => S3CollectionIndex | undefined,
    private readonly hintCanSafelyContribute: (
      index: S3CollectionIndex,
      query: Readonly<Record<string, any>>,
      options?: FindOptions,
    ) => boolean,
    private readonly selectSource: (
      query: Record<string, any>,
      options: FindOptions | undefined,
      sink: ExplainSink | undefined,
      readOptions: CandidateReadOptions | undefined,
    ) => Promise<S3CandidatePlan<T>>,
  ) {}

  containsOr(query: Record<string, any>): boolean {
    return Object.entries(query).some(([field, value]) => {
      if (field === '$or') return true;
      if (field !== '$and' || !Array.isArray(value)) return false;
      return value.some(clause =>
        isQueryObject(clause) && this.containsOr(clause)
      );
    });
  }

  hasFullyIndexableOr(query: Record<string, any>): boolean {
    return Object.entries(query).some(([field, value]) => {
      if (
        field === '$or' &&
        QueryOptimizer.fullyIndexableOrPredicate(value) !== undefined
      ) {
        return true;
      }
      return (
        field === '$and' &&
        Array.isArray(value) &&
        value.some(clause =>
          isQueryObject(clause) && this.hasFullyIndexableOr(clause)
        )
      );
    });
  }

  hasUnrestrictedOr(tree: S3CandidateQueryTree): boolean {
    if (tree.kind === 'unrestricted') {
      return tree.reason === 'OR branch has no candidate source';
    }
    if (tree.kind === 'source') return false;
    return tree.children.some(child => this.hasUnrestrictedOr(child));
  }

  build(query: Record<string, any>): S3CandidateQueryTree {
    const children: S3CandidateQueryTree[] = [];
    const directFields: Record<string, any> = {};
    for (const [field, value] of Object.entries(query)) {
      if (field === '$and' && Array.isArray(value)) {
        for (const clause of value) {
          children.push(
            isQueryObject(clause)
              ? this.build(clause)
              : { kind: 'unrestricted', reason: 'invalid $and branch' },
          );
        }
      } else if (field === '$or' && Array.isArray(value)) {
        children.push({
          kind: 'or',
          children: value.map(clause =>
            isQueryObject(clause)
              ? this.build(clause)
              : { kind: 'unrestricted', reason: 'invalid $or branch' }
          ),
        });
      } else if (field.startsWith('$')) {
        children.push({ kind: 'source', query: { [field]: value } });
      } else {
        directFields[field] = value;
      }
    }
    if (Object.keys(directFields).length > 0) {
      children.unshift({ kind: 'source', query: directFields });
    }
    if (children.length === 0) {
      return { kind: 'unrestricted', reason: 'empty query branch' };
    }
    if (children.length === 1) return children[0];
    return { kind: 'and', children };
  }

  classify(
    tree: S3CandidateQueryTree,
    hintedIndex?: S3CollectionIndex,
    options?: FindOptions,
  ): S3CandidateQueryTree {
    if (tree.kind === 'source') {
      const analysis = QueryOptimizer.analyze(tree.query);
      if (analysis.idLookup) return tree;
      const normalIndex = this.findBestIndex(
        analysis.indexQuery,
        undefined,
        undefined,
        false,
      );
      return normalIndex ||
        (
          hintedIndex &&
          this.hintCanSafelyContribute(
            hintedIndex,
            analysis.indexQuery,
            options,
          )
        )
        ? tree
        : { kind: 'unrestricted', reason: 'no index source for branch' };
    }
    if (tree.kind === 'unrestricted') return tree;

    const children = tree.children.map(child =>
      this.classify(child, hintedIndex, options)
    );
    if (tree.kind === 'or') {
      return children.some(child => child.kind === 'unrestricted')
        ? { kind: 'unrestricted', reason: 'OR branch has no candidate source' }
        : { kind: 'or', children };
    }

    const restricted = children.filter(child =>
      child.kind !== 'unrestricted'
    );
    if (restricted.length === 0) {
      return { kind: 'unrestricted', reason: 'AND has no candidate source' };
    }
    return {
      kind: 'and',
      children: [
        ...restricted,
        ...children.filter(child => child.kind === 'unrestricted'),
      ],
    };
  }

  async buildExecutable(
    tree: S3CandidateQueryTree,
    sink: ExplainSink | undefined,
    readOptions: CandidateReadOptions | undefined,
    options?: FindOptions,
  ): Promise<S3ExecutableCandidateTree<T> | undefined> {
    if (tree.kind === 'unrestricted') return undefined;
    if (tree.kind === 'source') {
      const plan = await this.selectSource(
        tree.query,
        options,
        sink,
        readOptions,
      );
      return plan.kind === 'scan'
        ? undefined
        : { kind: 'source', plan };
    }

    const unrestrictedBranches = tree.children.filter(child =>
      child.kind === 'unrestricted'
    ).length;
    const built: S3ExecutableCandidateTree<T>[] = [];
    for (const child of tree.children) {
      if (child.kind === 'unrestricted') continue;
      const executable = await this.buildExecutable(
        child,
        sink,
        readOptions,
        options,
      );
      if (!executable) {
        if (tree.kind === 'or') return undefined;
        continue;
      }
      built.push(executable);
    }
    if (built.length === 0) return undefined;
    return {
      kind: tree.kind,
      children: built,
      branches: tree.children.length,
      unrestrictedBranches,
    };
  }
}

function isQueryObject(value: unknown): value is Record<string, any> {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}
