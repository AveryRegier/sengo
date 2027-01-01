# Phase 6: estimate and select plans

Goal: rank already-safe candidate plans by expected S3 cost.

Do not begin before Phase 5 passes.

## Deliver

- estimates from persisted build statistics;
- estimated versus actual counters in explain;
- deterministic plan tie-break.
- explicit index-hint and natural-scan plan selection.

## Explicit hints

Sengo hint policy is a **soft source anchor**. A hint directs index
participation in the safe candidate plan; it does not force that index to
replace the complete AND/OR plan. `$natural` is the only exclusive plan hint.

Honor hints supplied in `FindOptions` or through the cursor. The cursor method
must be deferred until execution and preserve MongoDB's fluent behavior.

An index name or key-pattern hint:

- resolves against declared indexes, including the `_id` index;
- ranks that index as the first source when it can safely contribute to the
  candidate plan;
- may scan or otherwise read the hinted index when the query does not provide
  usable keys but the index can still preserve the candidate-set invariant;
- composes with companion indexes for multi-index AND and OR plans rather than
  discarding those safe sources;
- intersects the hinted source with companion sources for AND;
- preserves a hinted OR branch and unions it with every other safe OR branch;
- does not replace a viable multi-index plan with a collection scan solely
  because the hint cannot contribute usable keys;
- never drops a full post-load correctness check;
- produces a server error if the named index or exact key pattern does not
  exist;
- records the hinted index as anchored in explain even when the winning plan
  is a composed AND/OR tree.

`{ $natural: 1 }` and `{ $natural: -1 }` force a forward or reverse collection
scan respectively. They bypass index candidate selection and report a scan plan.
`null` and an empty object do not force a plan. Invalid hint shapes fail
explicitly.

The hinted index wins source selection only when it safely contributes. Missing
indexes are errors. An existing but unusable source is retained only as an
explain fact, and normal safe companion plans continue. Statistics may estimate
composition cost but must not remove the hinted safe source.

This is intentionally Sengo-specific. MongoDB usually treats a hint as a forced
query access path. Sengo instead favors the dominant storage cost goal:
preserving every safe AND/OR candidate restriction that reduces S3 document
GETs. Result compatibility, hint validation, sort/limit correctness, and
post-load verification remain MongoDB-compatible expectations; exact planner
forcing is not.

Cursor configuration after execution starts must reject with an initialized-
cursor error.

## Estimation model

Use Phase 1 build statistics:

```text
If there are not multiple candidate indexes to compare for a given use, ignore the stats.
average memberships per entry = membershipCount / entryCount
equality candidate estimate = average memberships per entry
in estimate = matching entry count × average memberships per entry
intersection estimate = minimum child estimate
union estimate = minimum(collectionDocumentCount, sum child estimates)
```

These are ranking heuristics, not guaranteed bounds. Actual IDs loaded from an
entry prove membership counts and supersede statistical estimates.

Estimated S3 cost priority:

1. document GETs;
2. index entry GET/HEADs;
3. list operations;
4. transferred bytes.

## Safety rules

- estimates rank safe plans; they never prove correctness;
- stale or absent stats may choose a slower plan but cannot remove candidates,
  claim exact coverage, or change skip correctness;
- no safe index plan is replaced by scan solely because stats are missing;
- exact window safety precedes cheap estimated cost;
- plan selection remains deterministic.

Initial ranking:

1. exclusive natural hint;
2. exact window safety;
3. hinted safe source anchor;
4. estimated document GETs;
5. estimated index entry reads;
6. estimated bytes;
7. index name tie-break.

## Explain

Report estimated and actual values separately:

- candidate source indexes;
- candidate estimate and actual loaded ID count;
- estimated and actual index entry reads;
- estimated and actual document GETs;
- estimated index bytes;
- the hinted index and whether it contributed as a source;
- companion index composition for AND and OR;
- why an existing hinted index could not contribute, when applicable;
- winning and rejected plan reasons.

Statistics affect selection only. They do not remove full post-load
verification requirements from earlier phases.

## Relevant files

- selection and estimates:
  `client/src/client/search/queryOptimizer.ts`;
- S3 execution and counters:
  `client/src/repository/s3/s3CollectionStore.ts`;
- persisted stats:
  `client/src/repository/s3/s3CollectionIndex.ts`;
- explain plan serialization: `client/src/client/explain.ts`;
- deterministic cost contract:
  `client/tests/client/search/query-optimizer-plan.test.ts`.
- hint compatibility and execution contract:
  `client/tests/client/search/index-hint.test.ts`.

## Checks

- repeated reports select same plans;
- plan costs track actual counters;
- S3 request cost does not regress;
- absent/stale stats preserve every true match and use viable indexes;
- legacy metadata remains usable.
- valid hints anchor source selection but preserve safe AND/OR composition;
- hinted indexes preserve result correctness and exact sort/limit behavior;
- missing hinted indexes fail before document loading;
- an unusable existing hint cannot disable safe companion indexes;
- hinted AND plans intersect all required sources and retain fewer document GETs;
- hinted OR plans retain every branch and deduplicate union candidates;
- `_id` hinted sort/limit uses at most one data listing and one document GET,
  with no secondary-index reads;
- reverse natural `findOne` uses at most one data listing and one document GET,
  with no index reads;
- natural hints force the requested scan direction;
- repeated plan reports select the hinted plan deterministically.

Exit: stable lower-cost safe plan selection.

Before starting, run:

```bash
npm run test:optimizer:report
npm test
```

Before completion, run:

```bash
npm run test:optimizer
npm test
npm run typecheck
```

Return to [phase index](../PHASES.md).

