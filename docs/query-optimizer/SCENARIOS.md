# Deterministic S3 optimization scenarios

Create one reusable fixture in `client/tests/client/search/query-optimizer-plan.test.ts`.

Use deterministic seed plus stable field distributions. Assert:

- result correctness;
- current request ceilings for document and index reads;
- exact S3 operation totals in report mode for human comparison;
- index entries loaded;
- explain plan shape;
- no collection scan when a candidate plan is available;
- cancellation stops more work.

Fixture:

- 240 documents;
- deterministic IDs;
- fields: `status`, `region`, `age`, `priority`, `tags`, optional `score`;
- skew: hot `status`, region-dependent age, correlated `region + priority`;
- indexes:
  - `status_1`;
  - `region_1`;
  - `age_1`;
  - `tags_1`;
  - `region_1_priority_1`;
  - `status_1_priority_1`.

Core optimization matrix:

1. Single equality entry.
2. `$in` on one index.
3. AND across two indexes: exact intersection.
4. AND with one narrowable and one post-load expression.
5. OR across two indexes: union and dedupe.
6. OR with one branch unable to narrow: scan fallback expected.
7. Compound final-field filtering.
8. Indexed sort plus limit with residual misses.
9. Skip after residual verification.
10. Multiple possible indexes with different entry density.
11. Count and distinct using keys only when exact.
12. Multikey overlap and dedupe.
13. Missing and null index equivalence.
14. Presence-sensitive expressions requiring post-load verification.
15. Legacy index metadata.
16. Early cursor close and cancellation.

Current implementation covers the active optimization and operator scenarios.
Items such as legacy metadata, multi-index AND, and multi-index OR are phase
targets where the current assertion may record baseline behavior rather than
the final optimized behavior.

When a phase improves request cost, lower the matching ceiling only after
reviewing baseline and current report. Do not “normalize” an increased ceiling
without a documented correctness or compatibility reason.

Operator coverage matrix:

- Logical: direct `$and`, `$or`, `$nor`, `$expr`.
- Equality: direct equality, `$eq`, `$ne`.
- Comparison: `$gt`, `$gte`, `$lt`, `$lte`.
- Membership: `$in`, `$nin`, `$all`.
- Shape: `$exists`, `$size`, `$elemMatch`, `$type`, `$mod`.
- Pattern/negation: `$regex` with `$options`, `$not`.

Each operator appears with at least one common indexed companion. Add complex
cases as nested `$and`/`$or`, range pairs, residual verification, and compound
index final-field filtering.

Test output should include compact baseline numbers:

```text
scenario seed documentGets indexEntryReads listReads candidates matched
```

Run report mode:

```bash
npm run test:optimizer:report
```

Run optimizer report with normal Sengo debug logging:

```bash
npm run test:optimizer:debug
```

Normal `npm run test:optimizer` suppresses scenario reports and Sengo logs.

Do not use wall-clock timing as pass/fail.

Use candidate and request counts as stable optimization contract.

Report output includes per-scenario and final totals:

```text
getObjects
headObjects
listObjects
collectionGets / collectionHeads / collectionLists
indexGets / indexHeads / indexLists
```

