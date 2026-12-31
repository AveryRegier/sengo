# Phase 6: estimate and select plans

Goal: rank already-safe candidate plans by expected S3 cost.

Do not begin before Phase 5 passes.

## Deliver

- estimates from persisted build statistics;
- estimated versus actual counters in explain;
- deterministic plan tie-break.

## Estimation model

Use Phase 1 build statistics:

```text
average memberships per entry = membershipCount / entryCount
equality candidate estimate = average memberships per entry
in estimate = matching entry count × average memberships per entry
intersection estimate = minimum child estimate
union estimate = minimum(collectionDocumentCount, sum child estimates)
```

These are ranking heuristics, not guaranteed bounds. Actual IDs loaded from an
entry prove membership counts and supersede statistical estimates.

Estimated S3 cost priority:

1. document GETs;
2. index entry GET/HEADs;
3. list operations;
4. transferred bytes.

## Safety rules

- estimates rank safe plans; they never prove correctness;
- stale or absent stats may choose a slower plan but cannot remove candidates,
  claim exact coverage, or change skip correctness;
- no safe index plan is replaced by scan solely because stats are missing;
- exact window safety precedes cheap estimated cost;
- plan selection remains deterministic.

Initial ranking:

1. exact window safety;
2. estimated document GETs;
3. estimated index entry reads;
4. estimated bytes;
5. index name tie-break.

## Explain

Report estimated and actual values separately:

- candidate source indexes;
- candidate estimate and actual loaded ID count;
- estimated and actual index entry reads;
- estimated and actual document GETs;
- estimated index bytes;
- winning and rejected plan reasons.

Statistics affect selection only. They do not remove full post-load
verification requirements from earlier phases.

## Relevant files

- selection and estimates:
  `client/src/client/search/queryOptimizer.ts`;
- S3 execution and counters:
  `client/src/repository/s3/s3CollectionStore.ts`;
- persisted stats:
  `client/src/repository/s3/s3CollectionIndex.ts`;
- explain plan serialization: `client/src/client/explain.ts`;
- deterministic cost contract:
  `client/tests/client/search/query-optimizer-plan.test.ts`.

## Checks

- repeated reports select same plans;
- plan costs track actual counters;
- S3 request cost does not regress;
- absent/stale stats preserve every true match and use viable indexes;
- legacy metadata remains usable.

Exit: stable lower-cost safe plan selection.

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

