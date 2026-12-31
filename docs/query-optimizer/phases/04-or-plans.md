# Phase 4: multi-index OR plans

Goal: union safe branch candidate sets before document loads.

Do not begin before Phase 3 passes.

Deliver:

- union plans across indexed OR branches;
- ID dedupe;
- safe common narrowing when one branch lacks direct source.

Rules:

- every OR branch contributes candidates or an explicit unrestricted source;
- never silently drop a branch;
- union does not imply global ordering;
- full query verification remains.

Checks:

- all-branch correctness;
- dedupe before document load;
- indexed OR fixture reduces GETs;
- no false scan replacement;
- nested AND/OR scenarios remain correct.

Exit: OR scenarios preserve correctness and reduce requests.

Return to [phase index](../PHASES.md).

