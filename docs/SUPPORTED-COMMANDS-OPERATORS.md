# Sengo Client MongoDB Support Analysis

This analysis is intentionally scoped to client API support (not shell command UX). Every support claim is backed by both implementation references and at least one test reference.

## Client API Commands

### Explain mode surface

Sengo supports the `explain` option on read and write operations to expose a rough MongoDB-style plan and cost report.

Supported verbosity values:

- `queryPlanner`
- `executionStats`
- `allPlansExecution`

Use cases:

- Validate whether a query is supported by Sengo's current operator surface.
- Check whether the query is using a usable index or falling back to a scan.
- Measure whether `sort` and `limit` are satisfied in index order.
- Inspect whether expressions are applied at the index or after loading documents.
- Estimate write cost, including which index entry files were updated.

Supported operations with explain:

- `find(query, { explain: '...' })`
- `findOne(query, { explain: '...' })`
- `countDocuments(filter?, { explain: '...' })`
- `insertOne(doc, { explain: '...' })`
- `insertMany(documents, { explain: '...' })`
- `updateOne(filter, update, { explain: '...' })`
- `updateMany(filter, update, { explain: '...' })`
- `findOneAndUpdate(filter, update, { explain: '...' })`
- `findOneAndReplace(filter, replacement, { explain: '...' })`
- `findOneAndDelete(filter, { explain: '...' })`
- `deleteOne(filter, { explain: '...' })`
- `deleteMany(filter, { explain: '...' })`

The explain result is shaped as a MongoDB-like object with `queryPlanner`, `executionStats`, and `writeStats` sections when applicable.

### Command Options Matrix

This section lists options supported by each client command, including commands with no options.

- SengoClient.db(dbName?)
  - Supported options/args: optional dbName (string), default memory
  - Implementation: default arg in [client/src/client/client.ts](../client/src/client/client.ts#L13)
  - Test: db().collection() usage in [client/tests/index.test.ts](../client/tests/index.test.ts#L10)
- SengoClient.close()
  - Supported options/args: none
  - Implementation: [client/src/client/client.ts](../client/src/client/client.ts#L20)
  - Test: close behavior in [client/tests/index.test.ts](../client/tests/index.test.ts#L32)
- SengoDb.collection(name)
  - Supported options/args: required name only
  - Implementation: [client/src/client/db.ts](../client/src/client/db.ts#L13)
  - Test: collection retrieval in [client/tests/index.test.ts](../client/tests/index.test.ts#L10)
- SengoDb.close()
  - Supported options/args: none
  - Implementation: [client/src/client/db.ts](../client/src/client/db.ts#L24)
  - Test: closed-store behavior after close in [client/tests/index.test.ts](../client/tests/index.test.ts#L33)
- SengoCollection.insertOne(doc)
  - Supports `options.explain`.
  - TypeScript infers `insertedId` from the collection's `_id` type, or `ObjectId` when omitted from the schema. Required schema IDs must be supplied.
  - Sengo intentionally treats an `ObjectId` and its exact 24-character hexadecimal string as one identity for `_id` and ordinary reference fields, including equality, `$in`, `$nin`, indexing, distinct, and uniqueness. Other types do not gain string-coercion equivalence; see [Sengo Design Decisions](SENGO-DESIGN-DECISIONS.md#_id-is-a-string-backed-storage-identity).
  - If an optional custom `_id` is omitted, Sengo generates an `ObjectId`; include `ObjectId` in the schema's `_id` union when relying on generated IDs.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Test: insertOne API in [client/tests/index.test.ts](../client/tests/index.test.ts#L12)
- SengoCollection.insertMany(documents, options?)
  - `documents` must be a non-empty array
  - `options.ordered` defaults to `true`; `false` continues after duplicate-key errors
  - `options.explain` supports queryPlanner, executionStats, and allPlansExecution
  - Successful result includes `acknowledged`, `insertedCount`, and `insertedIds` keyed by input index
  - Duplicate-key errors throw `MongoBulkWriteError` with `writeErrors` and partial `result`
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Tests: [client/tests/client/write/insertMany.test.ts](../client/tests/client/write/insertMany.test.ts)
- SengoCollection.bulkWrite(operations, options?)
  - `operations` must be a non-empty array of `insertOne`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, or `deleteMany` operations.
  - `options.ordered` defaults to `true`; `false` continues after write errors.
  - Successful results aggregate inserted, matched, modified, deleted, and upserted counts plus operation-indexed inserted/upserted IDs.
  - Write errors throw `MongoBulkWriteError` with operation indexes and the partial aggregate result.
  - Implementation: [client/src/client/write/bulk.ts](../client/src/client/write/bulk.ts)
  - Tests: [client/tests/client/write/bulkWrite.test.ts](../client/tests/client/write/bulkWrite.test.ts)
- SengoCollection.find(query, options?)
  - Supported options/args:
    - query required
    - options.sort supported
    - options.skip supported
    - options.limit supported
    - options.hint supported with an existing index name or key pattern as a
      soft source anchor; companion safe AND/OR sources remain active
    - `{ $natural: 1 }` and `{ $natural: -1 }` force forward and reverse collection scans
    - options.projection supported
      - supports inclusion/exclusion, including boolean and nonzero numeric inclusion values
      - supports computed fields using the supported expression operators
      - supports nested fields and dotted paths through objects and arrays
      - supports array operators `$slice`, `$elemMatch`, and positional `field.$` projection
      - positional projection uses retained query predicates to select the first matching array element
      - projection runs after filtering, sorting, and limiting, preserving indexed document-load efficiency
    - projection implementation: [client/src/util/projection.ts](../client/src/util/projection.ts)
    - projection compatibility test: [client/tests/client/search/projection-compatibility.test.ts](../client/tests/client/search/projection-compatibility.test.ts)
    - options.batchSize supported as a deferred cursor requirement
    - returned cursor supports `next`, `tryNext`, `toArray`, `hasNext`, async iteration, `forEach`, `isClosed`, `isExhausted`, `map`, `project`, `count`, `batchSize`, `sort`, `skip`, `limit`, `hint`, and `close`
    - changing `cursor.hint(...)` after cursor initialization throws
      `MongoInvalidArgumentError`
    - a hint that does not identify an existing index throws
      `MongoServerError` with code `2`
    - `null` and `{}` are inert; invalid hint shapes fail explicitly
    - cursor modifiers apply as sort, skip, then limit regardless of chain order
    - option and cursor-method forms remain lazy and use the same index planning and document-load path
    - indexed limits are applied after any filters and sort fields not fully covered by the index; unsorted queries stop loading candidates once enough documents match
  - Implementation:
    - FindOptions type in [client/src/client/search/types.ts](../client/src/client/search/types.ts)
    - cursor API and state management in [client/src/client/search/cursor.ts](../client/src/client/search/cursor.ts)
    - sort, skip, and limit handling in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Tests:
    - sort usage in [client/tests/client/search/compound-index.test.ts](../client/tests/client/search/compound-index.test.ts#L163)
    - limit usage in [client/tests/client/search/find/find-with-limit.test.ts](../client/tests/client/search/find/find-with-limit.test.ts#L53)
    - cursor contract in [client/tests/client/search/cursor.test.ts](../client/tests/client/search/cursor.test.ts)
    - index hint behavior and S3 cost in [client/tests/client/search/index-hint.test.ts](../client/tests/client/search/index-hint.test.ts)
- SengoCollection.findOne(query, options?)
  - Supported options/args:
    - query required
    - options.sort supported
    - options.limit accepted but internally forced to 1
    - uses the same filter and sort handling as `find`, with an implicit limit of one
  - Implementation:
    - public signature in [client/src/client/collection.ts](../client/src/client/collection.ts)
    - forced limit=1 merge in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Test: findOne with sort in [client/tests/client/search/find/findOne.test.ts](../client/tests/client/search/find/findOne.test.ts#L45)
- SengoCollection.countDocuments(filter?, options?)
  - Supported options/args:
    - filter optional (defaults to empty filter)
    - options.skip supported
    - options.limit supported
    - options.explain supported (`queryPlanner`, `executionStats`, `allPlansExecution`)
  - Implementation:
    - CountDocumentsOptions type in [client/src/client/search/types.ts](../client/src/client/search/types.ts)
    - method overloads and implementation in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
    - explain op typing in [client/src/client/explain.ts](../client/src/client/explain.ts#L3)
  - Tests:
    - filter/default count behavior in [client/tests/client/search/countDocuments.test.ts](../client/tests/client/search/countDocuments.test.ts#L24)
    - skip/limit options in [client/tests/client/search/countDocuments.test.ts](../client/tests/client/search/countDocuments.test.ts#L61)
    - explain mode in [client/tests/client/search/countDocuments.test.ts](../client/tests/client/search/countDocuments.test.ts#L83)
- SengoCollection.estimatedDocumentCount(options?)
  - Returns the collection's estimated total without accepting a query filter.
  - Memory backend reads its in-memory document count.
  - S3 backend uses paginated `ListObjectsV2` metadata for `collection/data/`
    and does not load documents or index entries.
  - Supported option: `maxTimeMS`; it is accepted but does not affect the estimate.
  - Implementation:
    - public signature in [client/src/client/collection.ts](../client/src/client/collection.ts)
    - store implementations in [client/src/repository/memory/memoryCollectionStore.ts](../client/src/repository/memory/memoryCollectionStore.ts)
      and [client/src/repository/s3/s3CollectionStore.ts](../client/src/repository/s3/s3CollectionStore.ts)
  - Test: [client/tests/client/search/estimatedDocumentCount.test.ts](../client/tests/client/search/estimatedDocumentCount.test.ts)
- SengoCollection.distinct(field, filter?)
  - Supported options/args:
    - field required; dotted paths traverse embedded documents and arrays of documents
    - filter optional (defaults to empty filter)
    - returns unique scalar, embedded, and array values while omitting missing fields
    - flattens one array level and preserves nested arrays as distinct values
  - Indexed equality filters on the distinct field avoid document loads.
  - Implementation: [client/src/client/search/distinct.ts](../client/src/client/search/distinct.ts)
  - Tests: [client/tests/client/search/distinct.test.ts](../client/tests/client/search/distinct.test.ts)
- SengoCollection.updateOne(filter, update, options?)
  - Supported options/args:
    - filter required
    - update required
    - supported update operators: `$set`, `$setOnInsert`, `$inc`, `$min`, `$max`, `$mul`, `$rename`, `$currentDate`, `$unset`, `$push`, `$addToSet`, `$pull`, `$pullAll`, and `$pop`
    - options.upsert inserts a document when no document matches
    - options.explain supports queryPlanner, executionStats, and allPlansExecution
  - Implementation:
    - method in [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
    - upsert option in [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Tests:
    - updateOne by _id in [client/tests/client/write/updateOne-byId.test.ts](../client/tests/client/write/updateOne-byId.test.ts#L16)
    - upsert and $setOnInsert in [client/tests/sengo-test-future-phases/upsert.test.ts](../client/tests/sengo-test-future-phases/upsert.test.ts#L1)
  - Returns `acknowledged`, `matchedCount`, `modifiedCount`, `upsertedCount`, and `upsertedId` (`null` when no upsert occurred).
- SengoCollection.findOneAndUpdate(filter, update, options?)
  - Selects one matching document, optionally using `options.sort`.
  - Returns the selected document before the update by default; `returnDocument: 'after'` returns the updated snapshot.
  - `options.projection` applies to the returned document only.
  - `options.upsert` inserts from equality fields in the filter and the update when no document matches. Upsert returns `null` for `before` mode and the inserted document for `after` mode.
  - `options.explain` reports the indexed selection plan and write cost.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Tests: [client/tests/client/write/findOneAndUpdate.test.ts](../client/tests/client/write/findOneAndUpdate.test.ts)
- SengoCollection.findOneAndReplace(filter, replacement, options?)
  - Selects one matching document with optional `options.sort` and replaces it while preserving `_id`.
  - Returns the original document by default; `returnDocument: 'after'` returns the replacement.
  - Supports `options.projection`, `options.upsert`, and `options.explain`.
  - Upsert behavior matches `findOneAndUpdate`.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Test: [client/tests/client/write/findOneAndReplace.test.ts](../client/tests/client/write/findOneAndReplace.test.ts)
- SengoCollection.replaceOne(filter, replacement, options?)
  - Replaces the first matching document while preserving its `_id`.
  - Rejects update-operator documents and replacement `_id` values that differ from the matched or upsert filter `_id`.
  - `options.upsert` inserts replacement contents when no document matches and inherits a direct `_id` from the filter when present.
  - `options.explain` reports write and index-maintenance costs.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts) and [client/src/client/write/replace.ts](../client/src/client/write/replace.ts)
  - Test: [client/tests/client/write/replaceOne.test.ts](../client/tests/client/write/replaceOne.test.ts)
- SengoCollection.updateMany(filter, update, options?)
  - Supported options/args:
    - filter required
    - update required; supports the same update operators as `updateOne`
    - options.upsert inserts one document when no document matches; `$setOnInsert` applies only to that insert
    - options.explain supports queryPlanner, executionStats, and allPlansExecution
  - Results include `acknowledged`, `matchedCount`, `modifiedCount`, `upsertedCount`, and `upsertedId`
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Tests: [client/tests/client/write/updateMany.test.ts](../client/tests/client/write/updateMany.test.ts)
- SengoCollection.deleteOne(filter, options?)
  - Deletes the first matching document and returns `acknowledged` with `deletedCount`.
  - `options.explain` reports document and index-entry write costs.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Tests: [client/tests/client/write/deleteOne.test.ts](../client/tests/client/write/deleteOne.test.ts) and [client/tests/repository/collectionIndex.test.ts](../client/tests/repository/collectionIndex.test.ts#L125)
- SengoCollection.findOneAndDelete(filter, options?)
  - Selects one matching document with optional `options.sort`, deletes it, and returns its snapshot.
  - Supports `options.projection` and `options.explain`.
  - Returns `null` without deleting when no document matches.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Test: [client/tests/client/write/findOneAndDelete.test.ts](../client/tests/client/write/findOneAndDelete.test.ts)
- SengoCollection.deleteMany(filter, options?)
  - Deletes every document matching the required filter and returns `acknowledged` with `deletedCount`.
  - `options.explain` reports document and index-entry write costs.
  - Implementation: [client/src/client/write/collection.ts](../client/src/client/write/collection.ts)
  - Test: [client/tests/client/write/deleteMany.test.ts](../client/tests/client/write/deleteMany.test.ts)
- SengoCollection.createIndex(keys)
  - Supported options/args:
    - single key string
    - single key object
    - array of strings/objects
    - `{ unique: true }` to enforce unique single-field or compound keys
  - Operational limitation: unique-index creation over existing documents
    requires paused writes; restart/recreate application clients afterward so
    they load the new index metadata. Online builds are not supported.
  - Implementation:
    - method signature in [client/src/client/collection.ts](../client/src/client/collection.ts)
    - normalization in [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L524)
    - string key normalization in [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L535)
    - object key normalization in [client/src/repository/collectionIndex.ts](../client/src/repository/collectionIndex.ts#L537)
  - Tests:
    - createIndex object key in [client/tests/repository/collectionIndex.test.ts](../client/tests/repository/collectionIndex.test.ts#L48)
    - compound/index-array key usage in [client/tests/client/listIndexes.test.ts](../client/tests/client/listIndexes.test.ts#L61)
    - unique insert/update, multikey, and S3 request-budget behavior in [client/tests/client/write/unique-index.test.ts](../client/tests/client/write/unique-index.test.ts)
- SengoCollection.dropIndex(name)
  - Supported options/args: required name only
  - Implementation: [client/src/client/collection.ts](../client/src/client/collection.ts)
  - Test: dropIndex behavior in [client/tests/repository/s3/s3CollectionStore.index.test.ts](../client/tests/repository/s3/s3CollectionStore.index.test.ts#L37)
- SengoCollection.listIndexes()
  - Supported options/args: none
  - Implementation: [client/src/client/collection.ts](../client/src/client/collection.ts)
  - Test: listIndexes output in [client/tests/client/listIndexes.test.ts](../client/tests/client/listIndexes.test.ts#L21)

## Query Expressions and Operators

Important:

- $limit is supported as a find/findOne option, not as a query expression operator.
  - option type: [client/src/client/search/types.ts](../client/src/client/search/types.ts)
  - find option handling: [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - findOne forced single-result behavior: [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - tests: [client/tests/client/search/find/find-with-limit.test.ts](../client/tests/client/search/find/find-with-limit.test.ts#L53), [client/tests/client/search/index-optimization-operators.test.ts](../client/tests/client/search/index-optimization-operators.test.ts#L56)
- Unsupported query operators throw `MongoNotImplementedError` before document
  loading. In explain mode, they remain unimplemented expressions with
  `appliedAt: 'notApplied'` instead of silently producing an empty result.
  The explicit scope decisions are:
  - Bitwise and geospatial features are out of scope in all forms, including
    query, expression, update, and aggregation operators. Model permissions as
    explicit fields or names in an array as described below; use a geospatial
    service for spatial queries.
  - `$where`, the `$function` expression, and the `$accumulator` accumulator
    are out of scope because executing user-supplied JavaScript creates
    security and denial-of-service risks. This exclusion applies even if
    aggregation support is added.
  - `$jsonSchema`, currently rejected BSON operations, Queryable Encryption,
    text-search indexes and `$text`, `$meta`, `$sampleRate`, `$toHashedIndexKey`,
    and other specialized prerequisites are potential 3.0 targets, not
    commitments. Sengo does not currently validate documents.
  - Validation: [queryValidation.ts](../client/src/client/search/queryValidation.ts)
  - Tests: [find-unsupported-operators.test.ts](../client/tests/client/search/find/find-unsupported-operators.test.ts)
- Rewrite bitwise permission filters as explicit capability fields. For
  example, replace `{ permissions: { $bitsAllSet: 5 } }` with
  `{ canRead: true, canApprove: true }`. A compound index on those booleans can
  narrow candidates for repeated query combinations.
- Alternatively, store permission names in an array and query with
  `{ permissionNames: { $all: ['read', 'approve'] } }`. `$all` is evaluated
  after document load, so combine it with indexed companion filters where
  possible and design array indexes carefully.

### Explain-guided index advice

A query is a good candidate for a new index when explain shows:

- `COLLECTION_SCAN` with no usable index
- `scanReason` set to a fallback reason
- `sortAppliedAfterLoad: true` for a query that includes a sort
- `limitAppliedAfterLoad: true` for a query that includes a limit
- unsupported operators or post-load filtering noted in `executionStats.expressionStats`

Use the supported compound-index guidance from [docs/SUPPORTED-INDEX-FEATURES.md](SUPPORTED-INDEX-FEATURES.md):

- put equality/prefix filter fields first
- use the final field for the sort or range portion of the query
- prefer patterns that reduce document fetches under `find(..., { sort, limit })`
- keep suggestions inside supported Sengo query features

### Explain schema summary

The explain result exposes a practical, Mongo-like summary for AI-based query optimization:

- `queryPlanner.winningPlan` for selected plan and candidate rejections
- `executionStats.stage`, `indexName`, `documentsLoaded`, and `scanReason`
- `executionStats.expressionStats` for index-vs-post-load placement
- `executionStats.indexSortLimitOptimization` for optimization detection
- `writeStats.indexEntryFilesUpdated` and `writeStats.indexWriteDetails` for writes

These fields are the contract the AI skill should use when deciding whether a query is valid and whether an index would materially help.

### Expression evaluation path

- Query match entrypoint: [client/src/client/search/queryFilter.ts](../client/src/client/search/queryFilter.ts)
- Comparison evaluator: evaluateComparison in [client/src/client/search/expression.ts](../client/src/client/search/expression.ts#L54)
- Operator registry: operatorRegistry in [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L25)

### `$expr`

- Evaluates a boolean or expression tree against each loaded document.
- Supported expression operators in the delivered contract: `$eq`, `$ne`, `$gt`,
  `$gte`, `$lt`, `$lte`, `$and`, `$or`, `$not`, `$cond`, `$ifNull`, `$switch`,
  `$multiply`, `$sum`, `$add`,
  `$subtract`, `$divide`, `$mod`, `$abs`, `$ceil`, `$exp`, `$floor`, `$ln`,
  `$log`, `$log10`, `$pow`, `$round`, `$sigmoid`, `$sqrt`, `$trunc`, `$sin`,
  `$cos`, `$tan`, `$asin`, `$acos`, `$atan`, `$atan2`, `$sinh`, `$cosh`,
  `$tanh`, `$asinh`, `$acosh`, `$atanh`, `$degreesToRadians`,
  `$radiansToDegrees`, `$concat`, `$indexOfCP`, `$ltrim`,
  `$replaceAll`, `$rtrim`, `$strLenCP`, `$substrCP`, `$toLower`, `$toString`,
  `$toUpper`, `$trim`, `$arrayElemAt`, `$arrayToObject`, `$concatArrays`,
  `$filter`, `$first`, `$firstN`, `$in`, `$indexOfArray`, `$isArray`, `$last`,
  `$lastN`, `$map`, `$objectToArray`, `$range`, `$reduce`, `$reverseArray`,
  `$size`, `$slice`, `$sortArray`, `$toArray`, `$zip`, `$let`, `$literal`, and
  `$convert`, `$cmp`, `$createObjectId`, `$mergeObjects`, `$setField`,
  `$unsetField`,
  `$allElementsTrue`, `$anyElementTrue`, `$setDifference`, `$setEquals`,
  `$setIntersection`, `$setIsSubset`, and `$setUnion`.
- `$cond` accepts either `{ if, then, else }` or a three-item array.
- `$ifNull` accepts two or more expressions and returns the first non-null,
  non-missing result.
- `$switch` accepts a non-empty `branches` array plus an optional `default`.
  Branches run in order and only the selected branch or default is evaluated.
- String expressions support field references, literals, and nested expressions.
  `CP` operators count Unicode code points rather than UTF-16 code units.
- `$trim`, `$ltrim`, and `$rtrim` accept `{ input, chars? }`. The optional
  character string is a set of code points removed from selected edges.
- `$replaceAll` accepts `{ input, find, replacement }` and uses exact,
  case-sensitive, non-normalizing string replacement.
- `$let` evaluates `vars` in the outer scope, exposes them only inside `in`,
  and rejects references to variables not yet defined. `$$ROOT` always refers
  to the processed document, while `CURRENT` can be rebound in `vars` to change
  the target of single-dollar field paths. `$$REMOVE` is a missing value,
  including dotted paths below it.
  `$literal` returns its operand without interpreting field references or
  expression-shaped objects.
- `$convert` accepts `{ input, to, onError?, onNull? }`, including supported
  string and numeric type identifiers. Integer conversions reject fractional,
  exponent, and hexadecimal strings; double conversion rejects empty,
  whitespace-only, and hexadecimal strings.
- `$add` preserves a single Date operand and adds numeric millisecond operands
  to Date operands.
- `$cmp` returns `-1`, `0`, or `1` using BSON-like comparison ordering.
  `$createObjectId` accepts `{}` and creates a fresh ObjectId per evaluation.
- Numeric and trigonometric expressions propagate null or missing values and
  reject non-numeric values, except `$sum`, which ignores them. `$round` and
  `$trunc` accept an optional decimal place. Set expressions use deep value
  equality; set-producing operators return de-duplicated arrays.
- Arithmetic and trigonometric expressions do not support BSON numeric wrappers
  (`Int32`, `Long`, `Double`, or `Decimal128`): evaluated operands, including
  values in a `$sum` array, raise `MongoServerError` code 14 rather than being
  converted or ignored. JavaScript numbers and supported date arithmetic remain
  supported; existing null/missing handling is unchanged. Support for these
  rejected BSON operations is a potential 3.0 feature.
- Comparison expressions use BSON-like ordering across mixed types. `$and`
  and `$or` evaluate operand truthiness, including empty-array identities;
  `$not` accepts one expression and negates its truthiness.
- `$mergeObjects` shallowly combines object inputs from left to right and
  ignores null or missing inputs.
- `$setField` immutably sets or removes one literal field name in an object
  input.
- `$unsetField` immutably removes one literal field name from an object input;
  null or missing input returns null.
- Array expressions accept field references and nested expressions. `$map`,
  `$filter`, and `$reduce` scope their named variables with `$$variable`; `$map`
  and `$filter` use `$$this` by default, while `$reduce` exposes `$$value` and
  `$$this`.
- `$firstN`, `$lastN`, `$sortArray`, `$zip`, and related array expressions run
  after document load. Use indexed companion predicates and indexed sort/limit
  paths to reduce S3 reads.
- Field references use strings beginning with `$`, such as `'$guestScore'`.
- `$expr` is applied after document loading. Regular companion predicates can still use indexes to reduce candidate documents and S3 reads.
- Explain reports `$expr` as implemented and applied at `postLoad`.
- Implementation: [client/src/client/search/expr/queryExpression.ts](../client/src/client/search/expr/queryExpression.ts)
- Test: [client/tests/client/search/find/find-expr.test.ts](../client/tests/client/search/find/find-expr.test.ts)
- Logical expression tests:
  [find-expr-and.test.ts](../client/tests/client/search/find/find-expr-and.test.ts),
  [find-expr-or.test.ts](../client/tests/client/search/find/find-expr-or.test.ts),
  and [find-expr-not.test.ts](../client/tests/client/search/find/find-expr-not.test.ts)
- Arithmetic tests:
  [client/tests/client/search/expr/arithmetic](../client/tests/client/search/expr/arithmetic)
- String-expression tests:
  [client/tests/client/search/expr/string](../client/tests/client/search/expr/string)
- Example:
  ```typescript
  collection.find({
    category: 'savory',
    $expr: { $gte: [{ $add: ['$guestScore', '$bonus'] }, 12] }
  })

  collection.find({
    $expr: {
      $eq: [
        { $trim: { input: { $concat: ['$prefix', ' ', '$name'] } } },
        'Cedar Risotto'
      ]
    }
  })
  ```

### Logical expression

- $and
  - Matches when every expression in its non-empty clause array matches.
  - Mandatory clause fields feed the selected index lookup; a compound index can use multiple clause fields, and `$in` values in an indexed prefix expand to multiple index-key lookups. The complete `$and` is still checked after candidate documents are loaded.
  - Implementation: matcher in [client/src/client/search/queryFilter.ts](../client/src/client/search/queryFilter.ts), index query preparation in [client/src/client/search/queryFilter.ts](../client/src/client/search/queryFilter.ts)
  - Test: [client/tests/client/search/find/find-and.test.ts](../client/tests/client/search/find/find-and.test.ts)
  - Example:
    ```typescript
    collection.find({
      $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }]
    })
    ```
- $or
  - Implementation: logical matcher in [client/src/client/search/queryFilter.ts](../client/src/client/search/queryFilter.ts)
  - Operator: [client/src/client/search/expr/logical/or.ts](../client/src/client/search/expr/logical/or.ts)
  - Test: $or query in [client/tests/client/search/find/find-or.test.ts](../client/tests/client/search/find/find-or.test.ts#L50)
- $nor
  - Matches when none of the query expressions in its non-empty clause array match, including missing fields unless a clause excludes them.
  - Queries containing `$ne` use a collection scan unless a safe exact `_id` lookup is available.
  - Implementation: [nor.ts](../client/src/client/search/expr/logical/nor.ts), [queryFilter.ts](../client/src/client/search/queryFilter.ts)
  - Test: [find-nor.test.ts](../client/tests/client/search/find/find-nor.test.ts)
  - Example: `collection.find({ $nor: [{ cuisine: 'French' }, { rating: { $lt: 3 } }] })`

### Comparison and membership operators

- $eq
  - Implementation: EqOperator in [client/src/client/search/expr/eq.ts](../client/src/client/search/expr/eq.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L26)
  - Test: $eq query in [client/tests/client/search/find/find-in.test.ts](../client/tests/client/search/find/find-in.test.ts#L57)
- $ne
  - A scalar operand excludes arrays containing that value; an array operand excludes matching whole arrays and matching array elements. Comparisons do not coerce strings and numbers.
  - `$ne: null` excludes missing and null values, including arrays containing null. Dotted paths account for missing elements and array traversal.
  - S3 documents use JSON serialization; full MongoDB BSON type and storage parity is not provided.
  - Queries containing `$ne` use a collection scan unless a safe exact `_id` lookup is available; index entries may omit matching array values.
  - Implementation: NeOperator in [client/src/client/search/expr/ne.ts](../client/src/client/search/expr/ne.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L27)
  - Test: [client/tests/client/search/find/find-ne.test.ts](../client/tests/client/search/find/find-ne.test.ts)
- $gt
  - Implementation: GtOperator in [client/src/client/search/expr/gt.ts](../client/src/client/search/expr/gt.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L28)
  - Test: $gt query in [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L110)
- $gte
  - Implementation: GteOperator in [client/src/client/search/expr/gte.ts](../client/src/client/search/expr/gte.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L29)
  - Test: $gte query in [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L126)
- $lt
  - Implementation: LtOperator in [client/src/client/search/expr/lt.ts](../client/src/client/search/expr/lt.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L30)
  - Test: $lt query in [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L78)
- $lte
  - Implementation: LteOperator in [client/src/client/search/expr/lte.ts](../client/src/client/search/expr/lte.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L31)
  - Test: $lte query in [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L94)
- $in
  - Implementation: InOperator in [client/src/client/search/expr/predicate/membership/in.ts](../client/src/client/search/expr/predicate/membership/in.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L32)
  - Test: $in query in [client/tests/client/search/find/find-in.test.ts](../client/tests/client/search/find/find-in.test.ts#L49)
- $nin
  - Requires an array operand and selects values that do not match any operand, including missing fields.
  - Compares scalar and array elements without coercing types; exact embedded arrays and ordered embedded-document values are supported.
  - Invalid operands throw a server error with code `2`. For indexed final fields, missing values share the low-cost empty/null path so sort and limit remain optimized.
  - Implementation: NinOperator in [client/src/client/search/expr/predicate/membership/nin.ts](../client/src/client/search/expr/predicate/membership/nin.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L33)
  - Tests: [client/tests/client/search/find/find-nin.test.ts](../client/tests/client/search/find/find-nin.test.ts) and [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L254)
- $regex
  - Accepts a string pattern or `RegExp` value; direct field-level `RegExp` values are also supported.
  - Matches strings and immediate string elements of arrays. Non-strings, missing fields, and nested arrays do not match.
  - `$options` supports `i`, `m`, `s`, and `x`. Inline case toggles support `(?i)` and `(?-i)`.
  - Invalid flags, invalid patterns, invalid operands, `$options` without `$regex`, and operator objects nested under `$in` or `$nin` throw server errors.
  - Uses an index when the field occupies an index position where an `$eq` predicate is eligible, including `_id` data paths, single-field keys, compound lookup-key fields, and compound final fields. Other regex predicates are evaluated after document load.
  - Implementation: [RegexOperator](../client/src/client/search/expr/predicate/regex.ts)
  - Test: [client/tests/client/search/find/find-regex.test.ts](../client/tests/client/search/find/find-regex.test.ts)
  - Example: `collection.find({ title: { $regex: '^stone', $options: 'i' } })`
- $exists
  - Implementation: ExistsOperator in [client/src/client/search/expr/predicate/exists.ts](../client/src/client/search/expr/predicate/exists.ts#L3)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L34)
  - Test: $exists query in [client/tests/repository/indexEntry-optimization.test.ts](../client/tests/repository/indexEntry-optimization.test.ts#L305)
- $mod
  - Accepts exactly two finite numeric operands: a non-zero divisor and expected remainder. Numeric operands and field values are truncated toward zero before remainder evaluation.
  - Matches numeric scalar values and immediate numeric elements of arrays. Non-numeric, infinite, `NaN`, and missing values do not match.
  - A compound index can filter `$mod` before document load when the target is its final field and complete final-field values are stored. Other `$mod` queries evaluate after load; indexed companion filters and sort order can still reduce fetches.
  - Invalid operand shapes, types, or values throw a server error with code `2`.
  - Implementation: [ModOperator](../client/src/client/search/expr/predicate/mod.ts)
  - Test: [client/tests/client/search/find/find-mod.test.ts](../client/tests/client/search/find/find-mod.test.ts)
  - Example: `collection.find({ quantity: { $mod: [4, 1] } })`
- $all
  - Requires an array operand and matches when every operand matches the field, including scalar, array, nested-array, null, missing, and embedded-document values.
  - Supports `$elemMatch` operands, dotted paths through arrays, and indexed companion filters or indexed sort order.
  - Evaluated after document load; an empty operand matches no documents and non-array operands throw a server error with code `2`.
  - Implementation: [AllOperator](../client/src/client/search/expr/predicate/membership/all.ts)
  - Test: [client/tests/client/search/find/find-all.test.ts](../client/tests/client/search/find/find-all.test.ts)
  - Example: `collection.find({ ingredients: { $all: ['tomato', 'basil'] } })`
- $size
  - Matches only array fields whose exact length equals a non-negative integer operand.
  - Supports dotted paths through arrays and `$not`; scalar, null, object, and missing values do not match.
  - Evaluated after document load and never treated as an index-only predicate. Companion equality filters can still narrow candidates by index.
  - Implementation: [SizeOperator](../client/src/client/search/expr/predicate/array/size.ts)
  - Test: [client/tests/client/search/find/find-size.test.ts](../client/tests/client/search/find/find-size.test.ts)
  - Example: `collection.find({ ingredients: { $size: 2 } })`
- $elemMatch
  - Requires an array field and selects it only when one element satisfies every scalar or embedded-document criterion.
  - Supports embedded-document fields, logical criteria such as `$or`, nested array equality, and empty object criteria for composite elements.
  - Evaluated after document load. Indexed companion filters and indexed sort order can reduce document fetches.
  - Invalid non-object operands throw a server error with code `2`.
  - Implementation: [ElemMatchOperator](../client/src/client/search/expr/predicate/array/elemMatch.ts)
  - Test: [client/tests/client/search/find/find-elemMatch.test.ts](../client/tests/client/search/find/find-elemMatch.test.ts)
  - Example: `collection.find({ readings: { $elemMatch: { $gte: 60, $lt: 67 } } })`
- $type
  - Accepts `number`, `string`, `bool`, `object`, `array`, or `null` aliases, corresponding numeric type codes, and non-empty arrays of those values.
  - Matches scalar fields and immediate elements of array fields. Dotted paths traverse arrays; nested arrays are not recursively traversed.
  - Missing fields do not match, so `$not: { $type: ... }` includes missing values. Evaluated after document load; indexed companion filters and sort order can reduce fetches.
  - Invalid operands throw a server error: unknown or invalid type codes use code `2`, invalid entry shapes use code `14`, and empty arrays use code `9`.
  - Implementation: [TypeOperator](../client/src/client/search/expr/predicate/type.ts)
  - Test: [client/tests/client/search/find/find-type.test.ts](../client/tests/client/search/find/find-type.test.ts)
  - Example: `collection.find({ value: { $type: ['string', 'bool'] } })`
- $not
  - Negates a non-empty expression built from supported field operators; missing-field behavior depends on the negated expression.
  - Implementation: NotOperator in [client/src/client/search/expr/logical/not.ts](../client/src/client/search/expr/logical/not.ts#L6)
  - Registry: [client/src/client/search/expr/index.ts](../client/src/client/search/expr/index.ts#L37)
  - Test: [client/tests/client/search/find/find-not.test.ts](../client/tests/client/search/find/find-not.test.ts#L19)
  - Example: `collection.find({ rating: { $not: { $gt: 3 } } })`
  - A safe exact `_id` lookup can optimize `$not: { $ne: value }`; other queries containing `$ne` scan.
  - `$regex` expressions and direct `RegExp` values are supported.
  - Other negated expressions are not rewritten; in particular, negated ranges can match missing fields.

### Direct field equality expression (no operator object)

- Primitive equality matching
  - Implementation: evaluateComparison fallback in [client/src/client/search/expression.ts](../client/src/client/search/expression.ts#L71)
  - Test: direct equality query in [client/tests/client/search/find/find-in.test.ts](../client/tests/client/search/find/find-in.test.ts#L65)
- Array membership via direct equality
  - Implementation: array branch in [client/src/client/search/expression.ts](../client/src/client/search/expression.ts#L72)
  - Test: direct equality against array field in [client/tests/client/search/find/find-in.test.ts](../client/tests/client/search/find/find-in.test.ts#L81)

## Update Operators

- `$set` and `$setOnInsert` (the latter only when upserting).
- `$inc` increments numeric fields, creating missing fields; nonnumeric fields fail.
- `$min` assigns missing fields or replaces existing values only when the operand is smaller.
- `$max` assigns missing fields or replaces existing values only when the operand is larger.
- `$mul` multiplies numeric fields; missing fields become zero and nonnumeric values fail.
- `$rename` moves fields to another dotted path, overwrites the destination, and rejects `_id` or array-position changes.
- `$currentDate` assigns one operation timestamp as a `Date` by default or as a BSON `Timestamp` with `{ $type: 'timestamp' }`.
- `$unset` removes fields; missing fields are unchanged.
- `$push` appends one value to an array or creates an array when missing. Array values are appended as a single element.
  An operand with `$each` appends multiple values without flattening them. `$position` selects the insertion point, `$sort` orders the resulting array, and `$slice` keeps the requested first or last elements. Modifier processing is always `$position`, `$sort`, then `$slice`; without `$each`, modifier-shaped objects are appended literally.
- `$addToSet` appends values not already present or creates an array when missing. `$each` accepts multiple values; array and document values are compared without flattening.
- `$pull` removes every array element matching an exact value or supported field-operator condition. Missing fields are unchanged; non-array targets fail.
- `$pullAll` removes every array element exactly matching any listed value. Its operand must be an array; missing fields and empty operands are unchanged.
- `$pop` removes the first (`-1`) or last (`1`) array element. Missing fields and empty arrays are unchanged; non-array targets fail.
- These operators accept dotted paths and numeric array positions; positional update operators are not supported.
- Implementation: [update.ts](../client/src/client/write/update.ts).
- Tests: [write-parity.test.ts](../client/tests/client/write/write-parity.test.ts), [each.test.ts](../client/tests/client/write/op/each.test.ts), [position.test.ts](../client/tests/client/write/op/position.test.ts), [slice.test.ts](../client/tests/client/write/op/slice.test.ts), [sort.test.ts](../client/tests/client/write/op/sort.test.ts), [pull.test.ts](../client/tests/client/write/op/pull.test.ts), [pullAll.test.ts](../client/tests/client/write/op/pullAll.test.ts), [pop.test.ts](../client/tests/client/write/op/pop.test.ts).

Current limitation:

- Replacement documents, update pipelines, and positional update operators are rejected.
- `bypassDocumentValidation: true` is unsupported and throws
  `MongoNotImplementedError` before a write. Explain mode still returns write
  explain output; `false` leaves normal write behavior unchanged.

## Query Options

- sort
  - Implementation: sort application in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Test: sorted find in [client/tests/client/search/compound-index.test.ts](../client/tests/client/search/compound-index.test.ts#L163)
- find.skip
  - Applied after sort and before limit. Cursor `skip` and `find(..., { skip })` share this path.
  - Fully indexable queries can skip candidate IDs before loading documents when the selected index also satisfies the requested sort. Residual filters and post-load sorts retain enough candidates to preserve correctness.
  - Implementation: window handling in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Test: [client/tests/client/search/cursor.test.ts](../client/tests/client/search/cursor.test.ts)
- limit
  - Implementation: limit slicing in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Test: find with limit in [client/tests/client/search/find/find-with-limit.test.ts](../client/tests/client/search/find/find-with-limit.test.ts#L53)
  - Additional test: limit with comparison predicates in [client/tests/client/search/index-optimization-operators.test.ts](../client/tests/client/search/index-optimization-operators.test.ts#L56)
- countDocuments.skip
  - Implementation: option normalization and skip window in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Test: skip behavior in [client/tests/client/search/countDocuments.test.ts](../client/tests/client/search/countDocuments.test.ts#L61)
- countDocuments.limit
  - Implementation: count window limit in [client/src/client/search/collection.ts](../client/src/client/search/collection.ts)
  - Test: combined skip+limit behavior in [client/tests/client/search/countDocuments.test.ts](../client/tests/client/search/countDocuments.test.ts#L72)
- explain (find/findOne/countDocuments and write APIs)
  - Implementation: explain sink and verbosity types in [client/src/client/explain.ts](../client/src/client/explain.ts#L1)
  - Test: countDocuments explain output in [client/tests/client/search/countDocuments.test.ts](../client/tests/client/search/countDocuments.test.ts#L83)