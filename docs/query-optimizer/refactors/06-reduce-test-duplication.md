# Refactor 6: reduce test duplication

Goal: make optimizer and hint tests easier to extend without weakening contracts.

## Deliver

- shared deterministic fixtures;
- table-driven hint cases;
- reusable S3 request assertions;
- common explain plan matchers;
- explicit fixtures for cold reopen, stale/missing stats, exact-window
  precedence, sparse unique coverage, and memory/S3 parity.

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
