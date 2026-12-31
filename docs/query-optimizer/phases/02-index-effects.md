# Phase 2: explicit index effects

Goal: distinguish exact, narrowing, and none without changing execution.

Do not begin before Phase 1 passes.

Deliver:

- explicit index effect contract for each supported field operator;
- effect evaluated for a selected index, not globally per operator;
- explain reports candidate contribution separately from verification;
- existing plan and request path remains unchanged.

Rules:

- exact means no false positives for that expression;
- narrowing satisfies `true matches ⊆ candidate IDs`;
- none contributes no candidate restriction;
- whole-filter post-load verification remains baseline.

Checks:

- every supported operator classified;
- no-index/unsupported cases remain none;
- optimizer report unchanged;
- count/distinct optimization remains exact-only.

Exit: explicit effects visible; results and S3 costs unchanged.

Return to [phase index](../PHASES.md).

