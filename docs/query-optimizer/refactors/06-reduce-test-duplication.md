# Refactor 6: reduce test duplication

Goal: make optimizer and hint tests easier to extend without weakening contracts.

## Deliver

- shared deterministic fixtures;
- table-driven hint cases;
- reusable S3 request assertions;
- common explain plan matchers;
- explicit fixtures for cold reopen, stale/missing stats, exact-window
  precedence, sparse unique coverage, and memory/S3 parity.

## Start with

- `client/tests/client/search/query-optimizer-plan.test.ts`
  - deterministic fixture, scenario matrix, S3 report helpers;
- `client/tests/client/search/index-hint.test.ts`
  - hint, natural scan, cold reopen, and explain cases;
- `client/tests/client/search/plan-selection.test.ts`
  - dense/sparse stats selection and stale/missing stats;
- `client/tests/repository/s3/S3BucketSimulator.ts`
  - S3 request inspection;
- `client/tests/testutils/` and existing shared test fixtures.

Preserve scenario names and report labels. Extract setup and assertions only
after identifying representative duplicates across all three suites.

## Guardrails

- do not lower request ceilings or remove assertions;
- preserve report output and scenario names;
- retain focused failure messages;
- do not replace tests with implementation-level duplication.

## Checks

- repeated setup/assertion blocks are reduced;
- all optimizer scenarios remain individually diagnosable;
- cold reopen and stale/missing stats remain explicit;
- full tests, report, typecheck, and verify pass.

Stop for independent review before Phase 7.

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
