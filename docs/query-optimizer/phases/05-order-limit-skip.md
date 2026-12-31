# Phase 5: order, limit, and skip

Goal: preserve optimization through ordered and windowed multi-source plans.

Do not begin before Phase 4 passes.

## Deliver

- exact per-source ordering;
- merge globally ordered branches where safe;
- continued loading after residual false positives;
- skip safety gate.

## Ordering model

Track order independently as:

- `exact`: proves global requested order;
- `partial`: some local source order, not global order;
- `none`: no reusable order.

Per-entry compound order and IDs from multiple indexes are not automatically
global order. A union, intersection, or merge may claim exact order only with
an explicit proof and merge algorithm.

## Window rules

- limit may continue through post-load false positives until enough full-query
  matches exist;
- skip may move before document verification only when the complete filter and
  global order are exact, with no residual predicate that can remove a
  candidate;
- otherwise skip happens after full post-load verification;
- preserve bounded top-K behavior where full global sorting is still required;
- cancellation propagates through every active source and leaves no S3 work
  running.

## Relevant files

- ordered candidate source behavior:
  `client/src/repository/collectionIndex.ts`;
- multi-source S3 execution:
  `client/src/repository/s3/s3CollectionStore.ts`;
- sort/limit/skip cursor behavior:
  `client/src/client/search/collection.ts`;
- window/cancellation scenarios:
  `client/tests/client/search/query-optimizer-plan.test.ts`.

## Checks

- sorted fixture order remains exact;
- residual skip cannot drop true matches;
- false positives do not cause premature limit exhaustion;
- no concurrency or request regression;
- compound sorted fallback remains covered.

Exit: no correctness or request regression for sort, limit, and skip.

Before starting, run:

```bash
npm run test:optimizer:report
npm test
```

Before completion, run:

```bash
npm run test:optimizer
npm test
npm run typecheck
```

Return to [phase index](../PHASES.md).

