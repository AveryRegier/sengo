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

Fields other than `_id` use strict BSON-aware equality:

- number, string, date, array, document, and BSON identifier types remain
  distinct as appropriate;
- BSON numeric representations compare and deduplicate by numeric value;
- embedded documents preserve field order.

## Compatibility policy

When MongoDB compatibility and a Sengo storage invariant conflict:

1. Preserve the documented Sengo invariant.
2. Keep the exception narrowly scoped; do not generalize it into ordinary BSON
   comparison.
3. Add a focused compatibility test for the Sengo behavior.
4. Add or update this document and the operator/index documentation.
5. Record the difference as an explicit limitation, not as accidental MongoDB
   parity.

Do not remove `_id` string normalization to make generic BSON equality more
MongoDB-like. That would break direct object-key addressing and can replace one
S3 request with a scan or additional lookup. Adding a compatibility mode is
possible, but only if it has explicit API scope, tests, and no performance cost
for Sengo's default mode.

## Implementation boundary

- BSON value equality and ordering live in
  [`client/src/util/bsonValue.ts`](../client/src/util/bsonValue.ts).
- `_id` string identity uses `normalizeSengoId` in that module.
- S3 document paths and `_id` equality/membership operators are the consumers
  of that identity function.
- Other field values must use `bsonValueEquals`, `bsonValueCompare`, or
  `bsonValueKey`, not `String(value)`.
