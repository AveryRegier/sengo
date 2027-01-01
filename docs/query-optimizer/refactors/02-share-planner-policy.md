# Refactor 2: share planner policy

Goal: remove duplicated S3 and memory planning policy.

## Deliver

Share:

- hint eligibility;
- exact-window precedence;
- deterministic tie-breaking;
- safe index inclusion;
- candidate estimate comparison.

Keep storage-specific candidate access and execution in S3/memory adapters.

## Guardrails

- preserve backend-specific request and cancellation behavior;
- no intended policy drift between S3 and memory;
- backend limitations remain explicit.

## Checks

- S3 and memory use one policy object/module;
- policy has backend-independent tests;
- current result, explain, and S3 metrics remain unchanged;
- no S3 primitive leaks into shared policy.

Stop for independent review. Do not start Refactor 3 in same change.
