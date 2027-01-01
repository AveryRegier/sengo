# Phase 7: documentation consolidation

Goal: make completed optimizer behavior permanent, then remove temporary
delivery-plan files.

Do not begin before Phases 0–6 and all required intermediate refactors pass.

## Why

Phase documents are implementation boundaries, not long-term system
documentation. Deleting them without migration would lose correctness rules,
performance rationale, supported behavior, and explain contracts. This phase
turns implemented behavior into the repository's durable documentation.

## Deliver

- audit implemented optimizer behavior against Phases 0–6;
- update permanent system documentation with current behavior;
- preserve every adopted design decision and its reason;
- remove completed phase documents and obsolete optimizer-plan material;
- retain executable optimizer scenarios as regression contracts;
- remove stale phase links and temporary implementation references.

## Permanent documentation targets

- `docs/SENGO-DESIGN-DECISIONS.md`
  - candidate-set correctness invariant;
  - false-positive and false-negative policy;
  - exact, narrowing, and none index effects;
  - statistics as ranking heuristics only;
  - stale-stat behavior;
  - null/missing index equivalence versus document presence;
  - why S3 request cost dominates compatibility-only optimizations.
- `docs/INDEX-DESIGN.md`
  - persisted statistics and their meaning;
  - build-time UTF-8 byte-count semantics;
  - AND intersection, OR union, deduplication, and multikey behavior;
  - index order versus global order;
  - candidate iteration, cancellation, and bounded materialization.
- `docs/EXPLAIN-MODE-IMPLEMENTATION-GUIDE.md`
  - candidate source and contribution;
  - union/intersection candidate counts;
  - exact, narrowing, and verification reporting;
  - order capability;
  - estimated versus actual request and byte costs;
  - stale or missing statistics.
- `docs/SUPPORTED-INDEX-FEATURES.md`
  - operators and query combinations currently optimized;
  - count/distinct exact-proof requirements;
  - sort, limit, skip, AND, OR, multikey, and legacy-metadata behavior.

Update another existing system document instead only when it is the clear
owner of the behavior. Do not create another roadmap or duplicate design file.

## Migration rules

For each adopted rule, preserve:

- decision;
- why it exists;
- correctness or performance boundary;
- implementation evidence;
- relevant regression tests.

Do not preserve phase-only instructions as system policy. Examples include:

- current phase number;
- “do not implement future phase” boundaries;
- temporary request ceilings that were later intentionally reduced;
- completed milestones and baseline command snapshots;
- historical stash or investigation references.

Before deletion, build a migration checklist from:

- `DESIGN.md`;
- `MODEL.md`;
- `SCENARIOS.md`;
- `README.md`;
- `PHASES.md`;
- all files under `phases/`.

Mark each durable item migrated, retained, or intentionally rejected with a
short reason. Review rejected items for accidental loss.

## Cleanup boundaries

After permanent documentation and tests describe the completed behavior:

- delete `PHASES.md` and all phase files;
- delete `MODEL.md` if its types and invariants are represented in source and
  permanent docs;
- delete `SCENARIOS.md` if executable optimizer tests and permanent test
  documentation cover its cases;
- delete `README.md` if it only points to completed phase planning;
- delete `DESIGN.md` only after every durable decision and reason is migrated
  into a permanent design document;
- remove empty `docs/query-optimizer/` directories;
- keep `client/tests/client/search/query-optimizer-plan.test.ts` and optimizer
  package scripts.

Do not delete:

- executable regression coverage;
- S3 cost-report tooling;
- design decisions with no replacement;
- reasons required to avoid reintroducing a known regression;
- references required by supported-feature or explain documentation.

## Relevant files

- tests and cost report:
  `client/tests/client/search/query-optimizer-plan.test.ts`;
- optimizer implementation:
  `client/src/client/search/queryOptimizer.ts`;
- S3 selection/execution:
  `client/src/repository/s3/s3CollectionStore.ts`;
- index metadata:
  `client/src/repository/s3/s3CollectionIndex.ts`;
- explain implementation: `client/src/client/explain.ts`;
- permanent docs: files listed under **Permanent documentation targets**.

## Checks

- no `docs/query-optimizer` phase link remains;
- no permanent document calls completed work a future phase;
- every retained feature is represented in tests and supported-feature docs;
- every optimizer guarantee appears in a permanent design document;
- explanations include both actual status and reason for relevant tradeoffs;
- stale, null/missing, ordering, skip, and statistics rules remain documented;
- optimizer report remains available;
- all tests and type checks pass after deletion.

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

Exit: current optimizer status lives in permanent system documentation;
temporary phase planning is gone; durable decisions and reasons remain.
