# Phase 5: order, limit, and skip

Goal: preserve optimization through ordered and windowed multi-source plans.

Do not begin before Phase 4 passes.

## Deliver

- exact per-source ordering;
- merge globally ordered branches where safe;
- propagate outer `limit` and relevant `skip` demand into logical candidate
  plans;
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

- logical AND/OR candidate loading must be demand-driven: do not materialize a
  complete ID union/intersection before releasing the first usable document
  for a limited query;
- candidate and document concurrency must honor remaining demand rather than a
  fixed default batch that starts unrelated GETs;
- limit may continue through post-load false positives until enough full-query
  matches exist;
- skip may move before document verification only when the complete filter and
  global order are exact, with no residual predicate that can remove a
  candidate;
- otherwise skip happens after full post-load verification;
- preserve bounded top-K behavior where full global sorting is still required;
- cancellation propagates through every active source and leaves no S3 work
  running.

## Progressive sort emission

Apply `next()` release only when the next result is proven globally smallest
under the requested sort.

Safe streaming algorithms:

- a single exact ordered candidate stream;
- k-way priority-queue merge of exact ordered streams;
- indexed sorted entry iteration, including continued verification of residual
  predicates before emission.

For a k-way merge, every source must expose a verified head. The smallest head
can be emitted because every source's remaining values are at or after its
head. Refill only the emitted/rejected source. Apply deduplication before the
result is released.

Unsafe for first-result emission:

- ordinary sort over unordered documents;
- bounded top-K heap over unordered documents;
- external sort before a completed pass establishes global order.

These algorithms may release only after the input boundary needed for the
proof is reached. A bounded top-K heap can still bound memory by
`skip + limit`; it cannot stream early merely because the heap is full.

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
- limited OR/AND plans stop index and document work after required matches;
- `find(...).limit(1)` and `findOne` do not eagerly fetch the complete union;
- first sorted `next()` is released as soon as a k-way merge proof exists;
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

