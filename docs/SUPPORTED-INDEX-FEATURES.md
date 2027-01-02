# Sengo Index Feature Support Analysis

This document captures index features that are actually implemented and tested, focused on Sengo's S3-backed usage.

## Supported Index API Surface

- Create index
  - API: SengoCollection.createIndex in [client/src/client/collection.ts](../client/src/client/collection.ts)
  - Store implementation (S3): createIndex in [client/src/repository/s3/s3CollectionStore.ts](../client/src/repository/s3/s3CollectionStore.ts#L281)
  - Test: create index usage in [client/tests/repository/collectionIndex.test.ts](../client/tests/repository/collectionIndex.test.ts#L48)
- Drop index
  - API: SengoCollection.dropIndex in [client/src/client/collection.ts](../client/src/client/collection.ts)
  - Store implementation (S3): dropIndex in [client/src/repository/s3/s3CollectionStore.ts](../client/src/repository/s3/s3CollectionStore.ts#L69)
  - Test: dropIndex behavior in [client/tests/repository/s3/s3CollectionStore.index.test.ts](../client/tests/repository/s3/s3CollectionStore.index.test.ts#L37)
- List indexes
  - API: SengoCollection.listIndexes in [client/src/client/collection.ts](../client/src/client/collection.ts)
  - Includes default _id index in [client/src/client/collection.ts](../client/src/client/collection.ts)
  - Test: listIndexes output in [client/tests/client/listIndexes.test.ts](../client/tests/client/listIndexes.test.ts#L21)

## Supported Index Definition Forms

- String key: `createIndex('field')`
  - Normalization: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L535)
  - Test: string key normalization in [client/tests/repository/normalizeIndexKeys.test.ts](../client/tests/repository/normalizeIndexKeys.test.ts#L5)
- Object key: `createIndex({ field: 1 })`
  - Normalization: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L537)
  - Test: object key normalization in [client/tests/repository/normalizeIndexKeys.test.ts](../client/tests/repository/normalizeIndexKeys.test.ts#L16)
- Array keys / compound shape: `createIndex([{ a: 1 }, { b: -1 }])`
  - Normalization: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L529)
  - Test: array key normalization in [client/tests/repository/normalizeIndexKeys.test.ts](../client/tests/repository/normalizeIndexKeys.test.ts#L22)

Accepted order values in index definitions include `1`, `-1`, and `text` by type/normalization:

- Order type: [client/src/types.ts](../client/src/types.ts#L3)
- `text` normalization test: [client/tests/repository/normalizeIndexKeys.test.ts](../client/tests/repository/normalizeIndexKeys.test.ts#L19)

## Unique Indexes

- Create a unique single-field or compound index with
  `createIndex({ email: 1 }, { unique: true })`.
- Duplicate complete keys are rejected on insert and update; index creation
  rejects existing duplicates and does not publish invalid metadata.
- Missing and explicit `null` values share the same unique key. Compound
  uniqueness compares the complete tuple.
- Array values create deduplicated multikey memberships. Dotted paths through
  embedded-document arrays preserve same-element tuple correlation; parallel
  array expansion in one compound index is rejected.
- Unique checks use the related index entry. Ordinary inserts do not list the
  collection or read unrelated documents, and unique-index reads add no S3
  lookups compared with equivalent non-unique index reads.
- Writes from independent clients sharing S3 are covered by race tests when
  each client has loaded the unique index metadata.
- If an insert's document PUT times out, Sengo checks that exact document key.
  If the matching document is present or the verification read also fails,
  Sengo throws `MongoWriteOutcomeUnknownError` and keeps the unique claim to
  prevent a competing insert from creating a duplicate. Handle this as an
  unknown result, not a confirmed failure; blindly retrying with a different
  `_id` and the same unique value will be rejected.
- These claims are stored in S3 and do not expire when a Lambda invocation
  ends. If verification was inconclusive and the document was not actually
  stored, the claim can continue to block that unique value until it is
  explicitly repaired. Sengo currently does not automatically expire or
  rebuild such claims.
- Creating a unique index over existing documents is not an online operation.
  Pause writes during index creation, then restart or recreate application
  clients before writes resume. Each store caches index metadata when first
  loaded and does not automatically discover indexes created later by another
  client. Using a separate admin client is fine only with this pause-and-refresh
  procedure; it does not coordinate active application clients.
- Tests: [client/tests/client/write/unique-index.test.ts](../client/tests/client/write/unique-index.test.ts)

## Compound Index Behavior (Implemented)

- Non-final fields are required to satisfy compound index lookup
  - canSatisfyQuery: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L303)
- Non-final fields build the index storage key; final field is used for ordering/filtering within the entry
  - findKeysForQuery: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L418)
  - mapKeyValuesToIndexFormat: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L474)
- Final field sort preference in index scoring
  - scoreForQuery: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L329)
- Test coverage of compound usage and prefix matching
  - compound query test: [client/tests/client/search/compound-index.test.ts](../client/tests/client/search/compound-index.test.ts#L43)
  - prefix query test (first field only): [client/tests/client/search/compound-index.test.ts](../client/tests/client/search/compound-index.test.ts#L121)
  - sort-on-final-field preference test: [client/tests/client/search/compound-index.test.ts](../client/tests/client/search/compound-index.test.ts#L156)

## Index-Aware Sort and Limit Optimization

- Indexed `_id` sorting with a limit uses string ID order by default. Numeric or mixed-type IDs may require the collection-wide `idOrderingUnsafe` option to sort after loading candidates; see [FAQ](FAQ.md#how-do-i-sort-numeric-or-mixed-type-_id-values-correctly).
- Compound indexes trust final-field values by default; configure `finalFieldUnsafe` on each affected index if that assumption does not hold. See [FAQ](FAQ.md#how-do-i-disable-unsafe-compound-index-final-field-optimization).
- find path uses index candidates and index-specific options before document loads
  - findCandidates: [client/src/repository/s3/s3CollectionStore.ts](../client/src/repository/s3/s3CollectionStore.ts#L173)
  - buildIndexOptions: [client/src/repository/s3/s3CollectionStore.ts](../client/src/repository/s3/s3CollectionStore.ts#L213)
- IndexEntry applies filters/sort/limit in index space
  - toArray optimization entrypoint: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L170)
  - _id sort + limit optimization: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L177)
  - compound final-field sort optimization: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L197)
  - limit application: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L236)
- Tests
  - find limit minimizing document gets: [client/tests/client/search/find/find-with-limit.test.ts](../client/tests/client/search/find/find-with-limit.test.ts#L49)
  - operator + sort + limit optimization: [client/tests/client/search/index-optimization-operators.test.ts](../client/tests/client/search/index-optimization-operators.test.ts#L55)
  - index-entry-level limit/sort cases: [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L5)

## Index-Only countDocuments Optimization

Use this to make count queries fast and low-cost on S3:

- Add indexes for fields you use in `countDocuments` filters.
- Keep count filters focused on indexed fields when possible.
- Prefer equality and `$in` filters on indexed fields for best count performance.
- `$regex` filters and direct `RegExp` values enumerate matching index entries, then verify candidates when non-unique keys lose their original value types. Unique and type-preserving final-field regex predicates can avoid document loads.
- Non-unique index keys may lose value types. Such lookups remain narrowing and
  load candidate documents for verification instead of claiming an exact
  key-only result. ObjectId and its 24-hex string are an intentional Sengo
  identity exception.
- If your count filter includes non-indexed fields, Sengo may need to load candidate documents to finish filtering.

Recommended patterns:

- Single-field count filters:
  - create index: `createIndex({ status: 1 })`
  - count query: `countDocuments({ status: 'active' })`
- Compound count filters:
  - put exact-match filter fields first in the index
  - include additional filtered field(s) in the same compound index when counts commonly use them together

How to verify optimization:

- Run `countDocuments(filter, { explain: 'executionStats' })`.
- If explain shows `documentsLoaded: 0`, the count was satisfied from index lookup without document loads.

## Index-Related Operator Support in Indexed Retrieval

- Queries containing `$ne`, including inside `$not` or `$nor`, scan unless a safe exact `_id` lookup is available. Existing indexes can omit array matches or lack sufficient final-field values.
- `$and` mandatory clauses can supply fields to the selected index; compound indexes can use multiple clause fields.
  - `$in` within an indexed prefix expands to multiple index-key lookups using the existing lookup path.
  - For a compatible single-field sort, S3 orders candidates across all matching index entries and loads documents until the limit is met. Residual clauses are checked against the complete original query.
  - Final-field filtering and sorting trust stored values by default. ID-only entries can supply sort order, but final-field filters require document reads. For limited sorts, Sengo merges multiple ordered entries using loaded document values. Administrators can disable these optimizations per index with `finalFieldUnsafe`; dotted final fields fall back automatically.
  - Legacy compound tuples with stored sort values use the fast path without rebuilding.
  - Test: [client/tests/client/search/find/find-and.test.ts](../client/tests/client/search/find/find-and.test.ts)
- `$in` support in index key expansion for non-final fields
  - findKeysForQuery handles `$in`: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L432)
  - Test: indexed `$in` query behavior in [client/tests/client/search/find/find-in.test.ts](../client/tests/client/search/find/find-in.test.ts#L86)
- `$regex` and direct `RegExp` support
  - Lookup-key fields enumerate only matching S3 or memory index entries.
  - Compound final fields are filtered from stored sort values before sort/limit document loading.
  - The natural `_id` path enumerates matching document keys without loading non-matches.
  - Unindexed regex fields remain post-load residual predicates.
  - Test: [client/tests/client/search/find/find-regex.test.ts](../client/tests/client/search/find/find-regex.test.ts)
- Final-field filtering in index entries uses comparison operator functions
  - comparison dispatch in toArray: [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L224)
  - comparison function source: [client/src/client/search/expression.ts](../client/src/client/search/expression.ts#L39)
  - operator behavior tests: [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L77)

## Multi-index Candidate Plans

- AND intersects safe candidate IDs from all contributing indexes before
  document GETs and deduplicates multikey overlap.
- OR unions every safe indexed branch before document GETs. If a branch has no
  safe source, the OR is unrestricted unless another common predicate safely
  narrows it.
- Nested AND/OR keeps full post-load query verification.
- `limit` and `findOne` propagate remaining demand into logical plans; candidate
  work stops after the required verified results.
- Exact ordered sources can stream the proven next result. Ordered branch merge
  deduplicates IDs and refills only the consumed/rejected source.
- Skip applies before document verification only with exact full filtering and
  exact global order.

Index effects are `exact`, `narrowing`, or `none` for each selected expression.
`narrowing` is still an S3 optimization: it fetches only entry candidates, then
verifies documents.

## Plan Selection, Statistics, and Hints

- Build-time index metadata may contain optional `stats`.
- Statistics rank only already-safe plans. Missing or stale stats never remove a
  candidate, force a scan, or prove exactness.
- Deterministic tie-breaking uses exact window safety, hinted safe source,
  estimated document GETs, entry reads, bytes, then index name.
- Named/key-pattern hints are soft source anchors composed with safe AND/OR
  companions.
- `$natural: 1` and `$natural: -1` force forward/reverse collection scans.
- `null` and `{}` hints are inert; invalid or missing named indexes fail
  explicitly.
- The default `_id` index and direct `_id` lookup remain available to hints.

Tests:

- [client/tests/client/search/plan-selection.test.ts](../client/tests/client/search/plan-selection.test.ts)
- [client/tests/client/search/index-hint.test.ts](../client/tests/client/search/index-hint.test.ts)
- [client/tests/client/search/query-optimizer-plan.test.ts](../client/tests/client/search/query-optimizer-plan.test.ts)

## Practical Index Recommendation Rules (Safe)

- Recommend single-field indexes for repeated equality or `$in` filters on one field.
- Recommend compound indexes where:
  - leading fields are equality/prefix filters.
  - final field is the sort/range field.
- Prefer recommendations that pair with `find(..., { sort, limit })` to reduce S3 document fetches.
- Validate recommendations against the actual supported query operators in [docs/SUPPORTED-COMMANDS-OPERATORS.md](SUPPORTED-COMMANDS-OPERATORS.md).

## Scope Notes

- This document describes implemented and tested behavior in this repo's current codebase.
- Keep recommendations inside this tested surface to avoid suggesting indexes that do not provide real gains.
- Full-text search indexes and the `$text` query predicate are potential 3.0
  targets, not current search support; accepting `text` in an index definition
  does not implement full-text search.
- Do not suggest an index as a substitute for unsupported geospatial operators;
  Sengo has no `2d` or `2dsphere` planning.