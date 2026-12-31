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

## Candidate plan

```ts
type CandidatePlan =
  | CandidateSource
  | { kind: 'intersection'; children: CandidatePlan[] }
  | { kind: 'union'; children: CandidatePlan[] };
```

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

- exact indexed expression requires no filtering recheck;
- narrowing indexed expression requires post-load verification;
- `none` requires post-load-only evaluation.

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

Initial estimates:

```text
average memberships per entry = membershipCount / entryCount
equality candidates = average memberships per entry
in candidates = matching entry count * average memberships per entry
intersection estimate = minimum child estimate
union estimate = minimum(collection count, sum child estimates)
```

Statistics rank already-safe plans. They never prove correctness.

## Execution

Smallest exact/narrowing source becomes intersection seed set.
Union uses ID dedupe.
Candidate IDs remain lazy; cancellation propagates upstream.
Documents load only after ID-set operations where possible.

