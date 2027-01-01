# Optimizer model

## Expression effect

For a specific index:

```ts
type IndexEffect =
  | { kind: 'exact'; entryKeys: string[] }
  | { kind: 'narrowing'; entryKeys: string[] }
  | { kind: 'none' };
```

Invariant for `narrowing`:

```text
true matches subset candidate IDs
```

`exact` additionally guarantees no false positives for that expression.
It does not automatically prove the complete query, ordering, skip, or
document projection.

## Candidate plan

```ts
type CandidatePlan =
  | CandidateSource
  | { kind: 'intersection'; children: CandidatePlan[] }
  | { kind: 'union'; children: CandidatePlan[] };
```

Candidate source minimum:

```ts
type CandidateSource = {
  kind: 'id' | 'index' | 'scan';
  candidateProof: 'exact' | 'superset';
  order: 'exact' | 'partial' | 'none';
  verificationRequired: boolean;
};
```

An index source also records:

- index name;
- matched entry keys;
- contributed expression paths;
- candidate IDs already known, if loaded;
- estimated statistics.

AND intersects safe candidate sets.
OR unions all branch candidate sets.
If an OR branch has no candidate source, whole OR is unrestricted unless another safe common predicate narrows it.

## Plan properties

Track separately:

- candidate proof: exact or superset;
- order: exact, partial, or none;
- residual verification required;
- estimated candidates;
- estimated index entry reads;
- estimated index bytes;
- estimated document reads.

Do not overload `postLoad`:

- exact indexed expression needs no additional index filtering;
- narrowing indexed expression requires post-load verification;
- `none` requires post-load-only evaluation.

For a document-returning cursor, complete-filter post-load verification remains
the safe baseline. Removing redundant checks is a separate optimization.

## S3 statistics

Build-time metadata:

```ts
type IndexBuildStats = {
  version: 1;
  collectionDocumentCount: number;
  indexedDocumentCount: number;
  membershipCount: number;
  entryCount: number;
  totalEntryBytes: number;
};
```

Fields:

- `collectionDocumentCount`: documents read by index build scan;
- `indexedDocumentCount`: distinct IDs represented in at least one entry;
- `membershipCount`: sum of ID memberships across entries;
- `entryCount`: persisted entry files;
- `totalEntryBytes`: sum of serialized entry body bytes.

Counts and persistence:

- collect during index build;
- persist optional `stats` beside `name`, `keys`, and other index metadata;
- never require stats on legacy metadata;
- do not update globally on every document write in Phase 1;
- mark origin as build-time and permit estimates to become stale.

Phase 1 must document exact UTF-8 byte counting and how the S3 entry body maps
to `totalEntryBytes`.

Initial estimates:

```text
average memberships per entry = membershipCount / entryCount
equality candidates = average memberships per entry
in candidates = matching entry count * average memberships per entry
intersection estimate = minimum child estimate
union estimate = minimum(collection count, sum child estimates)
```

Statistics rank already-safe plans. They never prove correctness.

Backend-independent access-path ranking, estimate comparison, and hint safety
policy are shared from `client/src/repository/planner/`. Public hint syntax and
validation remain in `client/src/client/search/`.

## Execution

Smallest exact/narrowing source becomes intersection seed set.
Union uses ID dedupe.
Candidate IDs remain lazy; cancellation propagates upstream.
Documents load only after ID-set operations where possible.

ID-only count/distinct optimization requires an exact result proof. A
narrowing plan must load documents or use another exact proof.

