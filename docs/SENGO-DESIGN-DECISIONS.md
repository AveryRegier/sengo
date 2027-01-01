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
