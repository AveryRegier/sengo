# Phase 4: multi-index OR plans

Goal: union safe branch candidate sets before document loads.

Do not begin before Phase 3 passes.

## Deliver

- union plans across indexed OR branches;
- ID dedupe;
- safe common narrowing when one branch lacks direct source.

## Candidate proof

```text
matches(A OR B) ⊆ candidates(A) ∪ candidates(B)
```

Every branch must contribute either a safe candidate restriction or an
explicit unrestricted whole-collection source. If a branch is unrestricted,
direct union cannot narrow the OR.

An outer common predicate may narrow the complete OR:

```text
matches((A OR B) AND C)
⊆ candidates(C) ∩ (candidates(A) ∪ candidates(B))
```

Use that intersection only when `C` safely restricts the complete logical
expression.

## Design rules

- model unrestricted branches explicitly, including unsupported/no-index
  branches;
- never silently omit a branch;
- deduplicate IDs before document loads;
- union does not imply global ordering;
- retain full query verification;
- preserve each child's invariant through nested AND/OR plans;
- statistics may order work but cannot discard a branch.

## Relevant files

- logical candidate composition:
  `client/src/client/search/queryOptimizer.ts`;
- union execution: `client/src/repository/s3/s3CollectionStore.ts`;
- full logical verification:
  `client/src/client/search/queryFilter.ts`;
- explain source/verification reporting: `client/src/client/explain.ts`;
- OR scenarios:
  `client/tests/client/search/query-optimizer-plan.test.ts`.

## Checks

- all-branch correctness;
- dedupe before document load;
- indexed OR fixture reduces GETs;
- no viable indexed OR replaced by scan because stats are absent or stale;
- nested AND/OR scenarios remain correct.

Exit: OR scenarios preserve correctness and reduce requests.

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

