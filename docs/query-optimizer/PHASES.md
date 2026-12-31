# Phases

## Phase 0: executable baseline

Add deterministic S3 scenario fixture and output contract.
Capture current candidate IDs and request counts.
No optimizer behavior change.

Exit: same seed always produces same results and costs.

## Phase 1: index build statistics

Collect build-time counts and bytes.
Persist optional stats in index description.
Load legacy metadata safely without stats.
Expose stats in explain.

Exit: actual values match S3 fixture; no planner behavior change.

## Phase 2: explicit index effects

Replace implicit `residual` meaning with exact, narrowing, none.
Keep current plans and tests.
Explain distinguishes candidate effect from post-load verification.

Exit: no request-count or result change.

## Phase 3: multi-index AND

Build intersection plans.
Use ID presence before document loading.
Dedupe memberships.
Choose smallest estimated seed source.

Exit: AND scenarios reduce document GETs.

## Phase 4: multi-index OR

Build union plans for indexed branches.
Dedupe IDs.
Retain common safe narrowing when a branch lacks direct source.
Fall back to scan only when no safe smaller superset exists.

Exit: OR scenarios preserve correctness and reduce requests.

## Phase 5: ordering, limit, skip

Reuse exact per-source order when possible.
Merge globally ordered branches.
Continue after residual false positives until limit satisfied.
Apply skip before load only when full filter and order are exact.

Exit: no correctness or request regression.

## Phase 6: estimates and selection

Rank safe single- and multi-index plans using persisted stats.
Log estimate versus actual in explain.
Keep deterministic index-name tie-break.

Exit: repeated scenario suite selects stable lower-cost plans.

## Phase guardrails

Run after every phase:

```bash
npm test
```

Stop phase if:

- document GETs increase;
- candidate set loses a true match;
- scan replaces a viable index plan;
- skip moves before exact verification;
- cancellation leaves active S3 work.

