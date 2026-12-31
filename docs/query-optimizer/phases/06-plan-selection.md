# Phase 6: estimate and select plans

Goal: rank already-safe candidate plans by expected S3 cost.

Do not begin before Phase 5 passes.

Deliver:

- estimates from persisted build statistics;
- estimated versus actual counters in explain;
- deterministic plan tie-break.

Rules:

- estimates never prove correctness;
- exact loaded ID counts supersede estimates;
- stale or absent stats cannot enable false negatives;
- no safe index plan is replaced by scan only because stats are missing.

Initial ranking:

1. exact window safety;
2. estimated document GETs;
3. estimated index entry reads;
4. estimated bytes;
5. index name tie-break.

Checks:

- repeated reports select same plans;
- plan costs track actual counters;
- S3 request cost does not regress;
- legacy metadata remains usable.

Exit: stable lower-cost safe plan selection.

Return to [phase index](../PHASES.md).

