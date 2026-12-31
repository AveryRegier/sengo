# Query optimizer plan

Goal: minimize S3 requests while proving candidate correctness.

Plan:

1. Build deterministic S3 optimization scenarios.
2. Add build-time index statistics.
3. Model index effects as exact, narrowing, or none.
4. Build AND intersection and OR union plans across multiple indexes.
5. Reuse indexed sort/limit behavior.
6. Expand tests as optimizer gains capability.

Constraints:

- Every plan must be a superset of true matches.
- Full filter remains authoritative after document load.
- Skip applies to document candidates only when exactness and order are proven.
- No statistics may change correctness.
- No default scan replacement for an index plan.

Check optimizer progress using `npm run test:optimizer:report`.
Before completion, must pass `npm run verify`.
Run both before starting new phases, compare to final implementation.

Details:

- [Design rationale](./DESIGN.md)
- [Scenario contract](./SCENARIOS.md)
- [Optimizer model](./MODEL.md)
- [Delivery phases](./PHASES.md)

