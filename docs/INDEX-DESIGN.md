# Sengo Index Design

Sengo stores documents and index data as separate JSON objects in S3. Indexes have two jobs:

1. Find candidate document IDs without scanning every document.
2. For compound indexes, preserve ordering/filter values for the final index field so supported sort, range, and limit queries can fetch fewer documents.

The index key definition is ordered. Every declared field participates in the logical index key. Sengo's current S3 layout groups entries by the leading fields and stores the final field's value beside each document ID. This is a storage/query optimization, not a change to which fields define the index.

## Shared behavior and layout

### Documents

- Path: `collection/data/<_id>.json`
- Contents: The full document, including `_id`.
- `_id` lookups use this path directly.

The path is derived from the string form of `_id`. An `ObjectId` and matching
24-character hexadecimal string are one Sengo identity there and in ordinary
reference fields. No other JavaScript string collision is treated as identity;
see [Sengo Design Decisions](SENGO-DESIGN-DECISIONS.md#_id-is-a-string-backed-storage-identity).

### Index metadata

- Path: `collection/indices/<indexName>.json`
- Contents: index name, ordered key fields, and index options such as `unique`.
- Metadata without a `unique` property is a non-unique index.

Example:

```json
{
  "name": "category_1_priority_1",
  "keys": [
    { "field": "category", "order": 1 },
    { "field": "priority", "order": 1 }
  ],
  "stats": {
    "version": 1,
    "collectionDocumentCount": 240,
    "indexedDocumentCount": 238,
    "membershipCount": 240,
    "entryCount": 3,
    "totalEntryBytes": 1842
  }
}
```

`stats` is optional so older index metadata remains readable. It is gathered
during the existing index build:

- `collectionDocumentCount`: documents read by the build scan;
- `indexedDocumentCount`: distinct IDs represented in at least one entry;
- `membershipCount`: sum of memberships across entries;
- `entryCount`: persisted entry files;
- `totalEntryBytes`: sum of serialized entry-body UTF-8 bytes.

Statistics are build-time observations and may become stale after writes.
They rank safe plans but never prove completeness, exactness, order, or
membership. A caller can refresh all collection indexes through the shell
maintenance command `rebuildIndex --all`.

### Index entry objects

- Path: `collection/indices/<indexName>/<entryKey>.json`
- A single-field index uses the field value as `entryKey`.
- A compound index uses the values of all leading (non-final) fields, joined by `|` after URI encoding.
- The final declared field is stored with each ID in the entry data. It remains part of the logical compound key and provides ordering/filter data.

Unique indexes retain their current type-preserving entry formats. ObjectId and
matching hexadecimal-string lookups check both current encodings, so no index
serialization change is required.

Non-unique indexes retain stringified entry paths. Their 24-hex ObjectId values
normalize casing for one current entry key. Other lossy collisions are reported
as narrowing and verified after candidate documents load.

For example, index `{ category: 1, priority: 1 }` puts all documents with `category: "work"` in:

`tasks/indices/category_1_priority_1/work.json`

Its serialized entries retain `priority`:

```json
[["task-a", 1], ["task-b", 2], ["task-c", 4]]
```

The file is grouped by `category`; the tuples represented inside it are `(category, priority)`. The final field is not omitted from the index. It is omitted only from the S3 object path.

For `{ category: 1, status: 1, priority: 1 }`, the entry path is grouped by `category` and `status`, for example `work|active.json`; each ID in that entry carries its `priority`.

### Queries and sorting

For `{ category: 1, priority: 1 }`:

- `find({ category: "work" })` can read the grouped entry and return all its IDs.
- `find({ category: "work", priority: 2 })` can read the same entry and filter by the stored final-field value before loading documents.
- `find({ category: "work" }).sort({ priority: 1 }).limit(2)` can use the entry's ordering to fetch only the first two matching documents.

The final field is therefore useful even when it is also part of a unique index. Sorting is not needed to establish uniqueness. An exact lookup by all compound fields identifies at most one matching tuple under a unique constraint; the stored final-field value simply lets that lookup distinguish tuples sharing a leading-field entry.

Index ordering matters for sort optimization: the final field determines the order within a grouped entry. It does not mean that only the leading fields are indexed logically.

## Non-unique indexes

Non-unique indexes preserve the existing one-to-many behavior:

- Multiple documents may have the same single-field value.
- Multiple documents may have the same complete compound tuple.
- Each entry stores every matching `_id`. Compound entries also store the final field value per ID to support ordering and filtering.

Example, non-unique `{ category: 1, priority: 1 }`:

```json
[["task-a", 2], ["task-b", 2]]
```

Both documents have the same full tuple `("work", 2)` and both IDs remain in the grouped `work.json` entry. Ordinary index maintenance must not reject duplicate values.

## Unique indexes

A unique index constrains the complete logical key:

- Unique `{ email: 1 }`: no two documents may have the same `email`.
- Unique `{ category: 1, priority: 1 }`: no two documents may have the same `(category, priority)` pair.

For a unique compound index, the S3 entry file is still grouped by leading fields and may contain several IDs with different final-field values. It must not contain two different IDs with the same complete tuple.

Example, unique `{ category: 1, priority: 1 }`:

```json
[["task-a", 1], ["task-b", 2]]
```

Both entries share `category: "work"` but have distinct complete keys. A second document with `("work", 2)` must be rejected, while one with `("work", 3)` is allowed. The final field is part of the uniqueness comparison, not an extra value outside the index definition.

For a unique single-field index, the indexed value identifies the entry, and at most one document ID may own that value.

A unique index's complete-document-coverage proof is reconstructed from its
existing null-membership behavior when metadata is loaded. This correctness
fact is independent from optional build statistics, so a cold client can safely
use a unique hinted source without rescanning the collection or migrating index
objects.

### Concurrent writers

Sengo clients may run in separate Lambda processes with separate memory and caches. S3 is the shared authority; local cached index entries cannot decide uniqueness.

Updating a shared entry must use conditional S3 writes:

1. Load the entry and its ETag (or observe that the object does not exist).
2. Apply the local addition/removal to the loaded entry.
3. Write with `IfMatch` for an existing ETag, or `IfNoneMatch: '*'` when creating a missing entry.
4. On a conditional-write conflict, reload the current entry and reapply the local delta.
5. After reload, report a duplicate only if another `_id` owns the same complete logical key. An ETag conflict by itself is not a duplicate: a concurrent writer may have added a different final-field value to the same grouped entry.

This prevents two processes from silently overwriting each other's changes to one index-entry object. S3 does not provide a transaction spanning an index entry and its document object. Failure recovery for partial document/index updates must therefore be specified separately.

Unique-index creation over existing data is also a separate operation. The
scan, backfill, and metadata publication are not atomic with writes from other
stores/processes, so online unique-index builds are unsupported. Pause writes
while creating the index, then restart or recreate application clients before
resuming writes. Each store loads and caches index metadata once; a separate
admin client does not notify already-running clients about the new index.
Creating the index through the same collection/store is serialized with writes
through that store, but does not coordinate independent stores or processes.

Missing and explicit `null` values share one index value for equality and
ordering. That index equivalence does not prove document presence: `$exists`
remains a post-load predicate unless another candidate source safely narrows the
query. Array fields use deduplicated multikey memberships; dotted paths through
embedded-document arrays preserve same-element tuple correlation, while
parallel arrays in one compound index are rejected. Sparse and partial unique
indexes remain out of scope.

## Query performance

The primary performance goal is minimizing document fetches from S3:

1. Select an index that can provide candidate IDs.
2. Load relevant index entries.
3. Apply available final-field filtering/order and limit within entry data.
4. Fetch candidate documents and apply remaining query semantics.

For example, `{ category: 1, priority: 1 }` can support `find({ category: "work" }).sort({ priority: 1 }).limit(2)` because the entry is ordered by `priority`. Exact unique tuple lookup does not need sorting, but benefits from final-field filtering before document fetch.

Explain output and tests should distinguish index entries read from document objects fetched. S3 simulator assertions should verify both correctness and the number of document fetches.

## Candidate-plan composition

The optimizer first preserves all true matches, then minimizes requests.
For every plan:

```text
true matches ⊆ candidate IDs
```

- AND intersects safe candidate IDs from multiple indexes.
- OR unions every safe branch and deduplicates IDs.
- An unrestricted OR branch makes the direct union unrestricted unless another
  safe common predicate narrows the complete OR.
- The smallest estimated source seeds an intersection; statistics affect work
  order only.
- Full post-load query verification remains authoritative for document results.
- A narrowing plan may continue through false positives until `limit` is met.

Index effects are plan-specific: `exact`, `narrowing`, or `none`. `exact` proves
no false positives for the contributing expression. It does not by itself prove
the complete query, global order, skip, or projection.

## Planner implementation boundaries

- expression analysis and `exact`/`narrowing`/`none` policy:
  `client/src/client/search/queryOptimizer.ts` and operator handlers under
  `client/src/client/search/expr/`;
- shared hint, ranking, and estimate policy:
  `client/src/repository/planner/`;
- S3 plan selection and execution:
  `client/src/repository/s3/s3CollectionStore.ts`;
- logical iterator execution:
  `client/src/repository/logicalExecution.ts`;
- persistent index metadata and build statistics:
  `client/src/repository/s3/s3CollectionIndex.ts`;
- explain serialization:
  `client/src/client/explain.ts`.

## Ordering, demand, and cancellation

Track source order as exact, partial, or none. A compound entry's local order
or a multi-index source order is not automatically global order.

- A single exact ordered source can stream verified documents.
- Exact ordered sources can be merged lazily with a priority queue.
- A result is released through `next()` once no source can produce an earlier
  value.
- Residual predicates are verified before exposing a source head.
- Limit and remaining demand bound candidate/document concurrency.
- Unordered full sort and bounded top-K still consume their required input
  boundary before proving a first result.
- Skip remains after verification unless complete filter and global order are
  exact.
- Cancellation propagates through all active candidate/document iterators.

This preserves demand-driven reads without claiming that a bounded top-K heap
or unordered sort can stream its first result early.

## Hints

Named and key-pattern hints anchor a safe existing source but compose with
required AND/OR sources rather than replacing the complete safe plan. Exact
window plans take precedence. Missing indexes fail explicitly. Existing but
unusable hints remain explain facts and do not disable safe companions.

`{ $natural: 1 }` and `{ $natural: -1 }` are exclusive forward/reverse
collection scan hints. `null` and `{}` are inert.

## Optimizer cost contract

`client/tests/client/search/query-optimizer-plan.test.ts` is the deterministic
S3 performance and correctness contract. It covers supported operators,
AND/OR composition, multikey overlap, null/missing behavior, order/limit/skip,
cancellation, stats selection, and collection/index request categories.

Commands:

```bash
npm run test:optimizer
npm run test:optimizer:report
npm run test:optimizer:debug
```

Report output includes per-scenario and aggregate GET, HEAD, and list counts,
split between collection and index requests. Do not use wall-clock time as a
pass/fail condition. A request-ceiling increase requires a documented
correctness or compatibility reason.

## Compatibility and operational limits

- Non-unique indexes remain one-to-many.
- Unique constraints apply to complete index keys, not only S3 path prefixes.
- S3 object writes are conditional per object; no multi-object transaction is implied.
- Cross-process writes against an already-loaded unique index are tested with independent store/client instances sharing one S3 simulator.
- Index metadata and index entries are separate objects. Unique-index creation requires paused writes and refreshing/recreating clients afterward; online builds and automatic metadata refresh are unsupported.
