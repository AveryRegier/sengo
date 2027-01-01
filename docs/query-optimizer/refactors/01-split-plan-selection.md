# Refactor 1: split plan selection from execution

Goal: separate deciding a safe plan from executing it.

## Deliver

Extract the large S3 candidate-plan selection method into focused units:

- hint validation and resolution;
- safe candidate discovery;
- ranking;
- AND/OR plan composition;
- plan execution.

## Start with

- `client/src/repository/s3/s3CollectionStore.ts`
  - `selectCandidatePlan`;
  - `findBestIndex`;
  - `classifyCandidateQueryTree`;
  - `find` candidate-plan execution.
- `client/src/client/search/queryOptimizer.ts`
  - expression analysis consumed by plan selection.
- `client/src/repository/memory/memoryCollectionStore.ts`
  - current memory-side selection boundary and parity behavior.
- `client/src/client/explain.ts`
  - plan winner, estimate, and rejection event contracts.
- tests:
  - `client/tests/client/search/index-hint.test.ts`;
  - `client/tests/client/search/plan-selection.test.ts`;
  - `client/tests/client/search/query-optimizer-plan.test.ts`.

Read neighboring methods before extracting. The current S3 selector begins at
`selectCandidatePlan`; avoid moving iterator/execution behavior in this
objective.

## Guardrails

- preserve current S3 costs and candidate proof;
- do not change hint priority or exact-window rules;
- no new candidate types;
- explain must serialize the same winning plan.

## Checks

- selection code contains no document/index iteration execution;
- execution code receives an already-resolved plan;
- focused tests cover the moved decision boundaries;
- optimizer report and full validation are unchanged.

Stop for independent review. Do not start Refactor 2 in same change.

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
