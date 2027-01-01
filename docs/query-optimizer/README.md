# Query optimizer plan

Goal: minimize S3 requests while proving candidate correctness.

## Current state

Phase 0 is complete in commit history.

Current contract:

```bash
npm run test:optimizer
npm run test:optimizer:report
npm run test:optimizer:debug
```

Phase 4, multi-index OR plans, is complete.
Next implementation phase: Phase 5, order, limit, and skip planning.

Do not apply stash `compound-index-streaming-investigation` or reuse its
implementation. It is an earlier streaming experiment retained only for
reference. Continue from committed `main`.

Plan:

1. Build deterministic S3 optimization scenarios.
2. Add build-time index statistics.
3. Model index effects as exact, narrowing, or none.
4. Use AND intersection and OR union plans across multiple indexes.
5. Reuse indexed sort/limit behavior.
6. Expand tests as optimizer gains capability.
7. Consolidate durable decisions into system documentation and remove completed
   phase-plan files.

Constraints:

- Every plan must be a superset of true matches.
- Full filter remains authoritative after document load.
- Skip applies to document candidates only when exactness and order are proven.
- No statistics may change correctness.
- No default scan replacement for an index plan.

## Working protocol

Implement one phase at a time. Do not combine model, metadata, planner, and
execution rewrites in one change.

Before starting a phase:

```bash
npm run test:optimizer:report
npm test
```

Save report output for comparison. Before completing a phase, run:

```bash
npm run test:optimizer
npm run test
npm run typecheck
```

The custom repository instruction requires `npm test` before and after code
changes. `npm run verify` may additionally be used for a clean build.

Treat optimizer tests as optimization contracts, but do not infer safety from
request-count assertions. Candidate-set correctness and existing compatibility
tests remain mandatory.

If implementation requires changing Sengo semantics, stop and update the
design decision first. Do not silently encode a semantic change in optimizer
metadata or execution.

## Source map

Start from these current files:

- expression/index planning: `client/src/client/search/queryOptimizer.ts`;
- operator index capabilities:
  `client/src/client/search/expr/predicate/operator.ts` and operator files;
- full post-load filter: `client/src/client/search/queryFilter.ts`;
- expression explain: `client/src/client/search/expr/explain.ts`;
- query execution and windows:
  `client/src/client/search/collection.ts`;
- index candidate preparation:
  `client/src/repository/collectionIndex.ts`;
- S3 plan selection and execution:
  `client/src/repository/s3/s3CollectionStore.ts`;
- S3 index metadata and entry access:
  `client/src/repository/s3/s3CollectionIndex.ts`;
- optimizer contract:
  `client/tests/client/search/query-optimizer-plan.test.ts`.

Authority order:

1. repository instructions and `docs/SENGO-DESIGN-DECISIONS.md`;
2. current tests and executable behavior;
3. these optimizer documents;
4. explain output and historical implementation notes.

If prose conflicts with current code, preserve correctness and existing
performance, then update prose in the same small change.

Details:

- [Design rationale](./DESIGN.md)
- [Scenario contract](./SCENARIOS.md)
- [Optimizer model](./MODEL.md)
- [Delivery phases](./PHASES.md)

