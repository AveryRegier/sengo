# Phase 2: explicit index effects

Goal: distinguish exact, narrowing, and none without changing execution.

Do not begin before Phase 1 passes.

## Deliver

- explicit index effect contract for each supported field operator;
- effect evaluated for a selected index, not globally per operator;
- explain reports candidate contribution separately from verification;
- existing plan and request path remains unchanged.

## Model

```ts
type IndexEffect =
  | { kind: 'exact'; entryKeys: string[] }
  | { kind: 'narrowing'; entryKeys: string[] }
  | { kind: 'none' };
```

For exact or narrowing:

```text
true expression matches ⊆ returned candidate IDs
```

`exact` additionally guarantees no false positives for the contributing
expression. `narrowing` permits false positives. `none` contributes no
candidate restriction.

## Design rules

- classify complete expression/index context, not operator in isolation;
- selected index, compound field position, logical parent, metadata
  completeness, and multikey behavior may change the effect;
- `postLoad` means verification location, not lack of index usefulness;
- exact for one expression does not prove full filter, requested order, skip,
  or projection;
- whole-filter post-load verification remains the baseline for document
  results;
- missing and `null` are one indexed logical value, but index equivalence must
  not prove document-level `$exists` behavior;
- count/distinct may avoid document GETs only with exact proof for the complete
  result;
- unsupported/no-index cases are `none`;
- explain candidate contribution and post-load verification separately.

## Relevant files

- expression plan analysis: `client/src/client/search/queryOptimizer.ts`;
- operator contract and handlers:
  `client/src/client/search/expr/predicate/operator.ts` and sibling files;
- post-load filter: `client/src/client/search/queryFilter.ts`;
- expression explain: `client/src/client/search/expr/explain.ts`;
- optimizer tests:
  `client/tests/client/search/query-optimizer-plan.test.ts`.

## Checks

- every supported operator classified;
- no-index/unsupported cases remain none;
- missing/null and `$exists` remain correctly distinguished;
- optimizer report unchanged;
- count/distinct optimization remains exact-only.

Exit: explicit effects visible; results and S3 costs unchanged.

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

