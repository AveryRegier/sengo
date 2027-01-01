# Refactor 4: centralize estimates

Goal: represent cost composition once.

## Deliver

Extract estimate construction for:

- leaf index sources;
- AND/intersection;
- OR/union;
- document/index/list reads;
- transferred index bytes.

Use the same types in planner selection and explain serialization.

## Guardrails

- estimates never prove correctness;
- exact loaded IDs supersede estimates;
- missing/stale stats remain safe fallbacks;
- no formula or tie-break behavior change.

## Checks

- no duplicated estimate formulas across S3, memory, and explain;
- stale/missing stats tests pass;
- deterministic plan selection remains unchanged;
- estimated and actual counters stay distinct.

Stop for independent review. Do not start Refactor 5 in same change.
