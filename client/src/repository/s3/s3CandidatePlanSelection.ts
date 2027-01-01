import type { ExplainSink } from '../../client/explain.js';
import type { PlanEstimate } from '../planner/estimates.js';
import type { ExplainVerbosity } from '../../client/explain.js';
import { NullExplainSink } from '../../client/explain.js';
import { QueryOptimizer } from '../../client/search/queryOptimizer.js';
import type { FindOptions, Hint } from '../../client/search/types.js';
import type { CandidateReadOptions } from '../index.js';
import { S3CollectionIndex } from './s3CollectionIndex.js';
import { hintCanSafelyContribute } from '../planner/policy.js';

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

export type S3ImmutablePlanContext = Readonly<{
  normalizedHint?: Hint;
  analysis: ReturnType<typeof QueryOptimizer.analyze>;
  window: Readonly<{
    sort: Readonly<Record<string, 1 | -1>>;
    skip: number;
    limit?: number;
  }>;
  availableIndexes: readonly S3CollectionIndex[];
  hintedIndex?: S3CollectionIndex;
  isIndexSafe: (
    index: S3CollectionIndex,
    query: Readonly<Record<string, any>>,
    options?: FindOptions,
  ) => boolean;
  indexStats: (
    index: S3CollectionIndex,
  ) => Readonly<NonNullable<S3CollectionIndex['stats']>> | undefined;
  explainPolicy: Readonly<{
    enabled: boolean;
    emitBranchWinners: false;
    verbosity?: ExplainVerbosity;
  }>;
}>;

export function createS3ImmutablePlanContext(options: {
  query: Record<string, any>;
  findOptions?: FindOptions;
  sink?: ExplainSink;
  normalizedHint?: Hint;
  availableIndexes: readonly S3CollectionIndex[];
  hintedIndex?: S3CollectionIndex;
  analysis?: ReturnType<typeof QueryOptimizer.analyze>;
}): S3ImmutablePlanContext {
  const indexes = Object.freeze([...options.availableIndexes]);
  const indexStats = new Map(indexes.map(index => [
    index,
    index.stats === undefined ? undefined : Object.freeze({ ...index.stats }),
  ]));
  const normalizedHint = options.normalizedHint &&
    typeof options.normalizedHint === 'object'
    ? Object.freeze({ ...options.normalizedHint })
    : options.normalizedHint;
  const sort = Object.freeze({
    ...options.findOptions?.sort,
  }) as Readonly<Record<string, 1 | -1>>;
  const context = {
    normalizedHint,
    analysis: options.analysis ?? QueryOptimizer.analyze(options.query),
    window: Object.freeze({
      sort,
      skip: options.findOptions?.skip ?? 0,
      ...(options.findOptions?.limit !== undefined
        ? { limit: options.findOptions.limit }
        : {}),
    }),
    availableIndexes: indexes,
    hintedIndex: options.hintedIndex,
    isIndexSafe: (
      index: S3CollectionIndex,
      query: Readonly<Record<string, any>>,
      findOptions?: FindOptions,
    ) => indexes.includes(index) &&
      hintCanSafelyContribute(index, query, findOptions),
    indexStats: (index: S3CollectionIndex) => indexStats.get(index),
    explainPolicy: Object.freeze({
      enabled: options.sink !== undefined && !(options.sink instanceof NullExplainSink),
      emitBranchWinners: false as const,
      ...(options.findOptions?.explain !== undefined
        ? { verbosity: options.findOptions.explain }
        : {}),
    }),
  };
  return Object.freeze(context);
}

export class S3CandidateQueryComposer<T> {
  constructor(
    private readonly findBestIndex: (
      query: Record<string, any>,
      options?: FindOptions,
      sink?: ExplainSink,
      allowSortOnly?: boolean,
      hintedIndex?: S3CollectionIndex,
      context?: S3ImmutablePlanContext,
    ) => S3CollectionIndex | undefined,
    private readonly selectSource: (
      query: Record<string, any>,
      options: FindOptions | undefined,
      sink: ExplainSink | undefined,
      readOptions: CandidateReadOptions | undefined,
      context: S3ImmutablePlanContext,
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
    context: S3ImmutablePlanContext,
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
        undefined,
        context,
      );
      return normalIndex ||
        (
          context.hintedIndex &&
          context.isIndexSafe(
            context.hintedIndex,
            analysis.indexQuery,
            options,
          )
        )
        ? tree
        : { kind: 'unrestricted', reason: 'no index source for branch' };
    }
    if (tree.kind === 'unrestricted') return tree;

    const children = tree.children.map(child =>
      this.classify(child, context, options)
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
    context: S3ImmutablePlanContext,
    options?: FindOptions,
  ): Promise<S3ExecutableCandidateTree<T> | undefined> {
    if (tree.kind === 'unrestricted') return undefined;
    if (tree.kind === 'source') {
      const plan = await this.selectSource(
        tree.query,
        options,
        sink,
        readOptions,
        context,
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
        context,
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
