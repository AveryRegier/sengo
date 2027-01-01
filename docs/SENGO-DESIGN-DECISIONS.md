# Sengo Design Decisions

Sengo is a cost-sensitive, MongoDB-compatible subset, not a MongoDB storage
engine. MongoDB behavior is the default compatibility target, but these
architecture decisions take precedence where full parity would undermine S3
request efficiency, simple object keys, or small-operation cost.

## `_id` is a string-backed storage identity

Sengo derives document object keys from the string form of `_id`:

```text
<collection>/data/<_id-string>.json
```

For this reason, `_id` identity operations intentionally normalize values with
`String(value)` semantics:

- an `ObjectId` and its 24-character hexadecimal string address the same
  document;
- primitive identifiers and their string form address the same document;
- exact `_id`, `$in`, and `$nin` matching use the same identity rule;
- direct `_id` lookups remain one S3 object-key request, with no scan or
  metadata fetch.

This is a deliberate Sengo behavior, even though MongoDB normally keeps BSON
strings and ObjectIds type-distinct. It is not a request to apply JavaScript
string coercion to other fields.

Ordinary fields use strict BSON-aware equality except for one practical
reference-identity rule: an `ObjectId` and the exact 24-character hexadecimal
string for that same ObjectId compare as one Sengo value. Reference fields
commonly contain either representation, so this keeps field equality, indexed
lookups, distinct, and unique constraints consistent with `_id`.

This exception does not coerce other values:

- numbers and numeric-looking strings remain distinct;
- dates, booleans, arrays, documents, and other BSON types remain distinct;
- uppercase/lowercase hexadecimal spellings identify the same ObjectId;
- no generic JavaScript `String(value)` coercion applies to ordinary fields;
- BSON numeric representations compare and deduplicate by numeric value;
- embedded documents preserve field order.

## Compatibility policy

When MongoDB compatibility and a Sengo storage invariant conflict:

1. Preserve the documented Sengo invariant.
2. Keep exceptions narrowly scoped to documented identity behavior.
3. Add a focused compatibility test for the Sengo behavior.
4. Add or update this document and the operator/index documentation.
5. Record the difference as an explicit limitation, not as accidental MongoDB
   parity.

Do not remove `_id` string normalization or the ObjectId/hex reference rule.
Removing either would make one logical identity address different documents or
index entries and can replace direct lookups with scans. Adding a compatibility
mode is possible, but only if it has explicit API scope, tests, and no
performance cost for Sengo's default mode.

## Implementation boundary

- BSON value equality and ordering live in
  [`client/src/util/bsonValue.ts`](../client/src/util/bsonValue.ts).
- `_id` document-path identity uses `normalizeSengoId` in that module.
- `sengoObjectIdHex` identifies only ObjectId/24-hex equivalence.
- All field equality and index-key semantics consume `bsonValueEquals`,
  `bsonValueCompare`, or `bsonValueKey`.
- Current unique-index entry encodings remain unchanged. Writes and lookups
  check the two existing representations (`ObjectId` and 24-hex string) so
  equivalent values share uniqueness without migrating data.
- Non-unique indexes retain their current stringified format, with 24-hex
  casing normalized during writes and lookups. ObjectId/hex collisions can then
  be exact; unrelated lossy collisions remain narrowing.

## Query optimizer correctness

The optimizer's first job is correctness. Its candidate-set invariant is:

```text
true matches ⊆ returned candidate IDs
```

False positives are acceptable because document loading verifies the complete
query. False negatives are not. For a selected index, an expression contributes:

- `exact`: no false positives for that expression;
- `narrowing`: a safe superset that still needs document verification;
- `none`: no candidate restriction.

The effect belongs to the complete expression/index context, not permanently
to an operator. Field position, multikey behavior, logical parent, selected
sort, and metadata completeness can change the result. `postLoad` describes
where verification occurs; it does not imply an index was useless.

AND intersects safe candidate sets and OR unions them. Every OR branch must
contribute a safe source or an explicit unrestricted source. IDs are deduplicated
before document loads. Candidate operations occur before document GETs whenever
index entries contain enough information.

Exact expression coverage does not automatically prove the complete filter,
global order, skip, or projection. Key-only `countDocuments` and `distinct`
therefore require an exact proof for the whole result. Skip may move before
document verification only when filtering and global order are exact and no
residual predicate can remove candidates. Otherwise skip applies after
verification.

Build-time index statistics rank already-safe candidate plans. They never prove
candidate coverage. Missing or stale statistics may choose a slower plan, but
must not remove candidates, claim exactness, replace a viable index with a
scan, or change skip correctness.

## Query optimizer cost policy

S3 request cost dominates planner estimates in this order:

1. document GETs;
2. index entry GET/HEADs;
3. list operations;
4. transferred index bytes.

The planner reuses a named or key-pattern index hint as a soft source anchor:
it retains the hinted safe source while composing all required AND/OR
restrictions. Exact window safety precedes a hint. An unusable existing hint
does not disable safe companion indexes. `$natural: 1` and `$natural: -1` are
the exceptions: they force forward and reverse collection scans.

This is deliberate Sengo policy. A forced MongoDB-style hint that discarded a
safe companion source could increase real S3 document reads, so hints do not
replace the complete safe candidate plan.

Limited logical plans stream candidates and honor remaining demand. Exact
ordered sources can release a verified result as soon as the next document is
globally proven; unordered full sort and bounded top-K inputs must wait until
their required input boundary is reached. Cancellation propagates upstream.
