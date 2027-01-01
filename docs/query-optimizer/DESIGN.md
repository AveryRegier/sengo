# Design rationale

## Goal

Minimize S3 requests while proving that every possible match remains in the
candidate set.

An optimizer may reduce work only after candidate correctness is established.
Statistics rank already-safe plans; they never prove correctness.

## Candidate-set invariant

For each expression and candidate plan:

```text
true matches ⊆ returned candidate IDs
```

False positives are acceptable. False negatives are not.

This invariant supports:

- exact index predicates;
- index predicates that only narrow;
- post-load verification of residual expressions;
- bounded retries through ordered candidates for limit.

## Why an expression may have several index effects

Index effect depends on the complete context:

- selected index;
- field position in compound key;
- indexed metadata completeness;
- multikey behavior;
- logical parent (`AND`, `OR`, `NOT`);
- required sort and skip.

Therefore effect is plan-specific, not a permanent property of an operator.

Use:

- `exact`: index proves this expression;
- `narrowing`: index returns a safe superset;
- `none`: index contributes no useful restriction.

Do not use `postLoad` to mean all three. `postLoad` describes verification
location, not index usefulness.

`exact` means an index source has no false positives for that expression. It
does not automatically authorize skipping final filter verification for
document-returning queries. The current Sengo cursor re-evaluates the complete
query after load. A later phase may omit redundant verification only after it
can prove the complete filter was consumed.

## Logical composition

AND can intersect candidate sets:

```text
matches(A AND B) ⊆ candidates(A) ∩ candidates(B)
```

OR can union candidate sets:

```text
matches(A OR B) ⊆ candidates(A) ∪ candidates(B)
```

If one OR branch has no candidate restriction, its candidate set is the whole
collection. Direct union then cannot narrow unless another safe common
predicate restricts the complete OR. That predicate is applied by
intersection with the OR candidate plan.

## Multiple indexes

One index is an implementation simplification, not a correctness requirement.

Plans may:

- intersect indexes for AND;
- union indexes for OR;
- use one compound index for several predicates;
- deduplicate IDs appearing in several memberships.

Candidate operations happen before document GETs when the index entries provide
enough information.

The smallest estimated source becomes the initial intersection set. This bounds
memory while preserving the full correctness invariant.

## Skip, limit, and ordering

Limit can continue consuming candidates until enough full-query matches exist.
False positives cost work but do not change correctness.

Skip is different. It may move before document verification only when:

- filtering is exact;
- ordering is exact and global;
- no residual predicate can remove candidates.

Otherwise skip applies after post-load verification.

ObjectId and its exact 24-character hexadecimal string share one logical
reference value. Therefore a non-unique stringified index entry can be exact for
that collision. Numeric-string, date-string, boolean-string, object, and array
collisions remain narrowing, load only entry candidates, and cannot authorize
candidate-level skip.

Ordering is a separate plan property:

- exact;
- partial;
- none.

Per-entry compound order and multi-index source order are not automatically
global order.

## Current S3 cost model

Initial statistics come only from information already observed during index
build:

- collection document count;
- indexed document count;
- membership count;
- entry count;
- serialized entry bytes.

Initial estimates:

```text
average memberships per entry = membershipCount / entryCount
equality candidate estimate = average memberships per entry
in estimate = matching entries × average memberships per entry
intersection estimate = minimum child estimate
union estimate = minimum(collection count, sum child estimates)
```

These are ranking heuristics, not guaranteed bounds. Only actual IDs loaded
from an entry can prove set membership. Request counts still dominate:

1. document GETs;
2. index entry GET/HEADs;
3. list operations;
4. transferred bytes.

Exact ID counts for an entry supersede statistical estimates once that entry is
loaded.

## Stale statistics

Index metadata is build-time data. Writes can make it stale.

Stale estimates may choose a slower safe plan. They must not:

- remove candidates;
- claim exact coverage;
- change skip correctness;
- replace a viable index with a scan.

## Null, missing, and document presence

Index design treats missing and explicit `null` fields as one logical index
value.

That index equivalence can support value comparison and ordering. It cannot by
itself prove document-presence predicates such as `$exists`.

Presence-sensitive expressions remain post-load unless another index source
provides a safe candidate restriction. Index equivalence must not become
document-level equivalence for these expressions.

## Explain

Explain should report these as different facts:

- candidate source indexes;
- exact or narrowing candidate contribution;
- union/intersection input and deduplicated candidate counts;
- indexed branches versus explicit unrestricted branches;
- common-predicate narrowing across an unrestricted OR;
- post-load verification;
- order capability;
- estimated versus actual S3 cost.

`postLoad` alone is insufficient because a plan can narrow substantially and
still require final verification.

## Deliberate non-goals

Initial optimizer work does not require:

- MongoDB statistics formats;
- probabilistic sketches;
- query feedback persistence;
- external sort;
- rewrite of index-entry serialization;
- collection scans to correct stale estimates.

Those can be reconsidered only after deterministic scenario data justifies them.

