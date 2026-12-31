# Phase 3: multi-index AND plans

Goal: intersect safe candidate IDs before document loads.

Do not begin before Phase 2 passes.

## Deliver

- AND candidate plans across multiple indexes;
- ID intersection and dedupe;
- smallest source used as seed;
- streamed document load after intersection.

## Candidate proof

For each exact or narrowing child:

```text
matches(child) ⊆ candidates(child)
```

Therefore:

```text
matches(A AND B) ⊆ candidates(A) ∩ candidates(B)
```

False positives are acceptable. False negatives are forbidden. Actual IDs
from loaded entries prove set membership; statistics only choose source order.

## Design rules

- exact and narrowing contributions remain distinct;
- stale estimates may affect source order, never correctness;
- intersect before document GETs when entries provide required IDs;
- use smallest estimated candidate source as the initial set;
- deduplicate IDs, including multikey overlap;
- retain full query verification;
- keep candidate iteration lazy and propagate cancellation upstream;
- never replace a viable index plan with a collection scan.

## Relevant files

- candidate plan and S3 execution:
  `client/src/repository/s3/s3CollectionStore.ts`;
- shared query preparation and index entry iteration:
  `client/src/repository/collectionIndex.ts`;
- S3 entry access: `client/src/repository/s3/s3CollectionIndex.ts`;
- explain sink and serializer: `client/src/client/explain.ts`;
- AND/multikey scenarios:
  `client/tests/client/search/query-optimizer-plan.test.ts`.

## Checks

- no true match lost;
- no duplicate output from multikey overlap;
- AND fixture document GETs decrease;
- no new list or scan;
- intersection ID work happens before avoidable document GETs;
- cancellation drains active work.

Exit: AND scenarios reduce document GETs with unchanged correctness.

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

