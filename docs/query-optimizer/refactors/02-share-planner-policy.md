# Refactor 2: share planner policy

Goal: remove duplicated S3 and memory planning policy.

Put backend-independent access-path policy and planner types in
`client/src/repository/planner/`. Public hint syntax and validation remain in
`client/src/client/search/hint.ts`; generic hint resolution and safety policy
belong in the shared planner.

## Deliver

Share:

- hint eligibility;
- exact-window precedence;
- deterministic tie-breaking;
- safe index inclusion;
- candidate estimate comparison.

Keep storage-specific candidate access and execution in S3/memory adapters.

## Start with

- `client/src/repository/s3/s3CollectionStore.ts`
  - `findBestIndex`;
  - `hintCanSafelyContribute`;
  - `selectCandidatePlan`.
- `client/src/repository/memory/memoryCollectionStore.ts`
  - `findBestIndex`;
  - hint and exact-window branches in `find`.
- `client/src/client/search/hint.ts`
  - public hint normalization and syntax validation.
- `client/src/repository/collectionIndex.ts`
  - shared index scoring and query satisfaction.
- tests:
  - `client/tests/client/search/index-hint.test.ts`;
  - `client/tests/client/search/plan-selection.test.ts`;
  - `client/tests/repository/memory/memoryCollectionStore.test.ts`.

Use the S3 implementation as the behavioral reference only after verifying the
Phase 6 tests. Keep backend-independent decisions in
`client/src/repository/planner/`, not in S3 code.

## Guardrails

- preserve backend-specific request and cancellation behavior;
- no intended policy drift between S3 and memory;
- backend limitations remain explicit.

## Checks

- S3 and memory use one backend-independent policy module;
- policy has backend-independent tests;
- current result, explain, and S3 metrics remain unchanged;
- no S3 primitive leaks into shared policy.

Stop for independent review. Do not start Refactor 3 in same change.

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
