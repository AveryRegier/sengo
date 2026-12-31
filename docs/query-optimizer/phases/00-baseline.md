# Phase 0: executable baseline

Status: complete.

No behavior change. Establish repeatable evidence before optimizer work.

## Why

Request ceilings alone do not prove correctness. The baseline must preserve
result correctness while recording stable S3 cost so later phases can prove
that an optimization improved work without changing behavior.

## Deliver

- deterministic seeded S3 fixture;
- operator/combination scenario matrix;
- result and request-cost assertions;
- quiet, report, and debug scripts;
- baseline documentation;
- repeated-run equality for results and S3 metrics.

## Fixture contract

Use one deterministic fixture with seed `0x5e60`, 240 documents, and stable
field distributions. Required fields are `status`, `region`, `age`, `priority`,
`tags`, and optional `score`. Create every index declared by the scenario file.

Cover supported logical, equality, comparison, membership, shape, and
pattern/negation operators, plus nested combinations. Core cases include
single-index lookup, AND, OR, compound final-field filtering, sort/limit,
residual skip, multikey dedupe, null/missing equivalence, presence checks,
legacy metadata, and early cancellation.

## Report contract

Quiet:

```bash
npm run test:optimizer
```

Report:

```bash
npm run test:optimizer:report
```

Debug:

```bash
npm run test:optimizer:debug
```

Report per-scenario and total `getObject`, `headObject`, and list operations,
split between collection and index requests. Do not use wall-clock time as a
pass/fail condition.

## Relevant files

- contract: `client/tests/client/search/query-optimizer-plan.test.ts`;
- scenario details: `docs/query-optimizer/SCENARIOS.md`;
- package scripts: root and `client/package.json`.

## Exit verified

- same seed produces same results and costs;
- full tests pass;
- report includes collection and index S3 operation totals.

Return to [phase index](../PHASES.md).

