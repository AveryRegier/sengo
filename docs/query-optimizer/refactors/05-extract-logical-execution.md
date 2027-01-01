# Refactor 5: extract logical execution

Goal: remove logical execution machinery from the collection store.

## Deliver

Extract independently testable units for:

- ordered merge;
- logical candidate iteration;
- intersection;
- union/deduplication;
- demand limiting;
- cancellation propagation.

## Start with

- `client/src/repository/s3/s3CollectionStore.ts`
  - logical candidate plan execution;
  - `mergeOrderedCandidates`;
  - intersection/union iteration;
  - iterator demand and cancellation helpers.
- `client/src/repository/s3/s3CollectionIndex.ts`
  - ordered entry access.
- `client/src/util/cancellableIterator.ts`;
- `client/src/util/iteratorDemand.ts`;
- tests:
  - `client/tests/repository/s3/s3CollectionStore.test.ts`;
  - `client/tests/repository/s3/s3CollectionStore.pagination.test.ts`;
  - logical AND/OR, early-close, limit, and sort cases in
    `client/tests/client/search/query-optimizer-plan.test.ts`.

Move execution behind injected candidate/document loaders. Do not move planner
selection in this objective.

## Guardrails

- no eager loading regression;
- preserve candidate iteration and `next()` release behavior;
- no extra document GET, index read, or list;
- storage access remains injected or adapter-based.

## Checks

- `s3CollectionStore.ts` primarily coordinates plan selection and adapters;
- direct unit tests cover moved execution units;
- all early-close, limit, skip, and residual tests pass;
- S3 report remains unchanged.

Stop for independent review. Do not start Refactor 6 in same change.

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
