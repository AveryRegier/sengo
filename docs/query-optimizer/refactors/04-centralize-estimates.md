# Refactor 4: centralize estimates

Goal: represent cost composition once.

The shared planner estimate module owns leaf, intersection, and union
composition. Adapters supply their existing membership, request, and byte
inputs; explain consumes the same estimate type. These estimates remain
heuristics and do not replace loaded candidate IDs.

## Deliver

Extract estimate construction for:

- leaf index sources;
- AND/intersection;
- OR/union;
- document/index/list reads;
- transferred index bytes.

Use the same types in planner selection and explain serialization.

## Start with

- `client/src/repository/s3/s3CollectionStore.ts`
  - `estimateIndexPlan`;
  - `estimateCandidateTree`;
  - estimate construction in intersection and logical-plan paths.
- `client/src/repository/s3/s3CollectionIndex.ts`
  - persisted `IndexBuildStats`.
- `client/src/client/explain.ts`
  - `PlanEstimate` and estimated-versus-actual serialization.
- `client/src/repository/index.ts`
  - stats contract shared by repository layers.
- tests:
  - `client/tests/client/search/plan-selection.test.ts`;
  - statistics tests under `client/tests/repository/s3/`;
  - optimizer explain cases in
    `client/tests/client/search/query-optimizer-plan.test.ts`.

Keep the source of truth close to the shared repository planner types, then
let explain consume that type rather than reconstructing estimates.

## Guardrails

- estimates never prove correctness;
- exact loaded IDs supersede estimates;
- missing/stale stats remain safe fallbacks;
- no formula or tie-break behavior change.

## Checks

- no duplicated estimate formulas across S3, memory, and explain;
- stale/missing stats tests pass;
- deterministic plan selection remains unchanged;
- estimated and actual counters stay distinct.

Stop for independent review. Do not start Refactor 5 in same change.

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
