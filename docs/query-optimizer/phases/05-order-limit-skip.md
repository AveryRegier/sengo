# Phase 5: order, limit, and skip

Goal: preserve optimization through ordered and windowed multi-source plans.

Do not begin before Phase 4 passes.

Deliver:

- exact per-source ordering;
- merge globally ordered branches where safe;
- continued loading after residual false positives;
- skip safety gate.

Rules:

- per-entry order is not automatically global order;
- limit may continue through false positives;
- skip moves before load only when full filter and global order are exact;
- cancellation propagates through all sources.

Checks:

- sorted fixture order remains exact;
- residual skip cannot drop true matches;
- no concurrency or request regression;
- compound sorted fallback remains covered.

Exit: no correctness or request regression for sort, limit, and skip.

Return to [phase index](../PHASES.md).

