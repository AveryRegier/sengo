# Frequently Asked Questions

## Which MongoDB features are intentionally unsupported?

- Bitwise and geospatial features are out of scope in all forms, including
  query, expression, update, and aggregation operators. Use explicit
  capabilities instead of bit masks, and a geospatial database or external
  search service for spatial queries.
- `$where`, `$function`, and `$accumulator` are out of scope because executing
  user-supplied JavaScript creates security and denial-of-service risks. This
  remains true if aggregation support is added. Rewrite `$where` with
  supported field predicates when possible.
- `$jsonSchema`, currently rejected BSON operations, Queryable Encryption,
  text-search indexes and `$text`, `$meta`, `$sampleRate`, `$toHashedIndexKey`,
  and other specialized prerequisites are potential 3.0 targets, not
  commitments. Sengo does not currently provide document validation.

See [Supported Commands and Operators](SUPPORTED-COMMANDS-OPERATORS.md) for
exact names and supported alternatives.

## How do I sort numeric or mixed-type `_id` values correctly?

By default, Sengo orders indexed candidate IDs as strings when serving a
`sort: { _id: 1 }` or `sort: { _id: -1 }` query with a limit. This is fast
for string and ObjectId IDs, but numeric IDs can sort incorrectly: for
example, string order puts `10` before `2`.

To disable this optimization for the whole collection:

```typescript
await collection.createIndex({ _id: 1 }, { idOrderingUnsafe: true });
```

This Sengo-specific option configures the existing `_id_` index; it does not
create a separate document index or rebuild secondary indexes. Verify it with
`await collection.listIndexes()`, which shows `idOrderingUnsafe: true` on
`_id_`. On S3, the option is stored in the collection's
`indices/_id_.json` metadata object.

With the option enabled, Sengo loads the selected index's candidates and
applies the document sort before the limit, which can require more S3 reads.
Sorting follows Sengo's existing comparison behavior, not full MongoDB BSON
type ordering.

Set `idOrderingUnsafe: false` using the same command to restore the fast
default when the collection's IDs support string ordering. S3 clients cache
index metadata: after changing the option, restart or recreate all other
clients using the collection so they load the updated setting.

## How do I disable unsafe compound-index final-field optimization?

By default, Sengo trusts compound index entries for final-field filtering and
sorting, including older entries with stored sort values. This fast path assumes
each indexed document has one comparable scalar final-field value and that its
stored representation matches document filtering and sorting. Multikey values,
mixed types, missing values, or other values that violate this assumption can
produce incorrect results.

Configure each affected compound index:

```typescript
await collection.createIndex({ category: 1, priority: 1 }, { finalFieldUnsafe: true });
```

Sengo still uses the non-final fields for lookup, but filters and sorts the
final field after loading candidates. This may require more S3 reads. The
option updates index metadata without rebuilding the index, preserves
uniqueness, and appears in `listIndexes()`. Set it to `false` to restore the
fast path after fixing the data. Dotted final fields fall back automatically.
When one entry has no stored sort values, Sengo trusts its ID order for sorting
but checks final-field filters after loading documents. For a limited sort over
multiple entries without complete sort values, Sengo loads their first documents
and merges the ordered entries, reading further documents as needed. This may
load at least one document per nonempty entry, or all candidates in the worst
case.

Writing to an ID-only entry may disturb its original order because Sengo cannot
compare existing IDs' missing sort values with new values. Set
`finalFieldUnsafe: true` if the order may be unreliable. To restore the fast
path, rebuild the index with stored sort values: coordinate a write pause, drop
and recreate the index, then refresh clients before resuming writes.

S3 clients cache index metadata. After changing this option, restart or
recreate all other clients using the collection before relying on the change.
