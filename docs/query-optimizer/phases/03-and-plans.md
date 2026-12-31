# Phase 3: multi-index AND plans

Goal: intersect safe candidate IDs before document loads.

Do not begin before Phase 2 passes.

Deliver:

- AND candidate plans across multiple indexes;
- ID intersection and dedupe;
- smallest source used as seed;
- streamed document load after intersection.

Rules:

- exact and narrowing contributions remain distinct;
- stale estimates may affect source order, never correctness;
- full query verification remains.

Checks:

- no true match lost;
- no duplicate output from multikey overlap;
- AND fixture document GETs decrease;
- no new list or scan;
- cancellation drains active work.

Exit: AND scenarios reduce document GETs with unchanged correctness.

Return to [phase index](../PHASES.md).

