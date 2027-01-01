# Refactor 3: use immutable plan context

Goal: resolve planner inputs once and preserve one decision through recursion.

## Deliver

Create an immutable context containing:

- normalized hint;
- query analysis;
- sort, skip, and limit window;
- available safe indexes;
- stats availability;
- explain policy.

Pass it through recursive AND/OR planning. Emit one winning-plan decision to
explain instead of allowing recursive subplans to overwrite it.

## Start with

- `client/src/repository/s3/s3CollectionStore.ts`
  - `selectCandidatePlan`;
  - `classifyCandidateQueryTree`;
  - logical-tree plan construction and recursive calls.
- `client/src/client/search/queryOptimizer.ts`
  - query analysis and candidate-tree definitions.
- `client/src/client/search/hint.ts`
  - normalized hint values.
- `client/src/client/explain.ts`
  - `onPlanWinner`, plan estimate, and rejected-plan sinks.
- tests:
  - nested AND/OR cases in
    `client/tests/client/search/query-optimizer-plan.test.ts`;
  - hint composition cases in
    `client/tests/client/search/index-hint.test.ts`.

The context should be created once after hint validation and before recursive
candidate-tree classification.

The context snapshots hint and sort objects, index membership, and index
statistics; it does not freeze live indexes or caller-owned BSON values.
Index safety is evaluated against each branch's analysis. Global skip and
limit remain outside branch selection, while the sort is available for
choosing and merging ordered sources.

## Guardrails

- no mutable planner state shared across recursive calls;
- preserve existing hint and exact-window precedence;
- cancellation and demand remain outside plan context.

## Checks

- deterministic nested-plan explain output;
- no accidental context mutation;
- nested AND/OR tests retain result and S3 counts;
- one winning-plan event per execution.

Stop for independent review. Do not start Refactor 4 in same change.

## Required validation

Run before edits and save `S3_TOTAL`:

```bash
npm run test:optimizer:report
npm test
```

Run after changes, sequentially:

```bash
npm run test:optimizer
npm run test:optimizer:report
npm test
npm run typecheck
npm run verify
```

Stop on failure or request-metric regression; do not weaken tests.
