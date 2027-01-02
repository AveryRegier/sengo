# Supported Commands and Operators (Skill Reference)

This reference is scoped to code generation for Sengo client users.

## Supported Commands

- `client.db(dbName?)`
- `db.collection(name)`
- `collection.insertOne(doc)`
- `collection.insertMany(documents, options?)`
- `collection.bulkWrite(operations, options?)`
- `collection.find(query, options?)`
- `collection.findOne(query, options?)`
- `collection.countDocuments(filter?, options?)`
- `collection.estimatedDocumentCount(options?)`
- `collection.distinct(field, filter?)`
- `collection.updateOne(filter, update, options?)`
- `collection.updateMany(filter, update, options?)`
- `collection.findOneAndUpdate(filter, update, options?)`
- `collection.findOneAndReplace(filter, replacement, options?)`
- `collection.findOneAndDelete(filter, options?)`
- `collection.replaceOne(filter, replacement, options?)`
- `collection.deleteOne(filter)`
- `collection.deleteMany(filter, options?)`
- `collection.createIndex(keys)`
- `collection.dropIndex(name)`
- `collection.listIndexes()`
- `client.close()`

## Supported Query Operators

- Logical: `$and`, `$or`, `$nor`
- Comparison/membership: `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$mod`, `$all`, `$size`, `$elemMatch`, `$type`, `$not`, `$regex`, `$options`
- Document expressions: `$expr` with `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`,
  `$and`, `$or`, `$not`, `$cond`, `$ifNull`,
  `$switch`, `$multiply`, `$sum`, `$add`, `$subtract`, `$divide`, `$mod`,
  `$abs`, `$ceil`, `$exp`, `$floor`, `$ln`, `$log`, `$log10`, `$pow`,
  `$round`, `$sigmoid`, `$sqrt`, `$trunc`, `$sin`, `$cos`, `$tan`, `$asin`,
  `$acos`, `$atan`, `$atan2`, `$sinh`, `$cosh`, `$tanh`, `$asinh`, `$acosh`,
  `$atanh`, `$degreesToRadians`, `$radiansToDegrees`, `$concat`,
  `$indexOfCP`, `$ltrim`, `$replaceAll`, `$rtrim`,
  `$strLenCP`, `$strLenBytes`, `$substr`, `$substrBytes`, `$substrCP`,
  `$strcasecmp`, `$split`, `$regexFind`, `$regexFindAll`, `$regexMatch`,
  `$replaceOne`, `$toLower`, `$toString`, `$toUpper`, `$trim`,
  `$arrayElemAt`, `$arrayToObject`, `$concatArrays`, `$filter`, `$first`,
  `$firstN`, `$in`, `$indexOfArray`, `$isArray`, `$last`, `$lastN`, `$map`,
  `$indexOfBytes`, `$objectToArray`, `$range`, `$reduce`, `$reverseArray`,
  `$size`, `$slice`,
  `$sortArray`, `$toArray`, `$zip`, `$let`, `$literal`, `$convert`, `$cmp`,
  `$avg`, `$max`, `$min`, `$maxN`, `$minN`, `$median`, `$percentile`,
  `$stdDevPop`, `$stdDevSamp`, `$top`, `$topN`, `$bottom`, `$bottomN`,
  `$createObjectId`, `$getField`, `$hash`, `$hexHash`, `$isNumber`, `$rand`,
  `$subtype`, `$toBool`, `$toDouble`, `$toInt`, `$toObject`, `$toObjectId`,
  `$toUUID`, `$tsIncrement`, `$tsSecond`, `$type`, `$similarityCosine`,
  `$similarityDotProduct`, `$similarityEuclidean`, `$mergeObjects`, `$setField`,
  `$unsetField`,
  `$dateAdd`, `$dateDiff`,
  `$dateSubtract`, `$dateTrunc`, `$dateFromParts`, `$dateFromString`,
  `$dateToParts`, `$dateToString`, `$toDate`, `$year`, `$month`, `$week`,
  `$dayOfMonth`, `$dayOfWeek`, `$dayOfYear`, `$hour`, `$minute`, `$second`,
  `$millisecond`, `$isoWeekYear`, `$isoWeek`, `$isoDayOfWeek`,
  `$allElementsTrue`, `$anyElementTrue`, `$setDifference`, `$setEquals`,
  `$setIntersection`, `$setIsSubset`, and `$setUnion`
- Direct equality is supported (for example `{ status: 'active' }`).

`$expr` is evaluated after candidate documents load. Use indexed regular
predicates alongside it to minimize S3 document fetches.
- Expression comparisons use BSON-like mixed-type ordering. `$and` and `$or`
  use expression truthiness and their empty-array identities; `$not` accepts
  exactly one expression.
- String expression operators accept literals, field references, and nested
  expressions. `$trim`, `$ltrim`, and `$rtrim` use `{ input, chars? }`;
  `$replaceAll` and `$replaceOne` use `{ input, find, replacement }`.
  `$regexFind`, `$regexFindAll`, and `$regexMatch` accept regex strings or
  `RegExp` values and optional regex options. `$split` accepts string or regex
  delimiters. `CP` operators use Unicode code-point positions; byte operators
  use UTF-8 byte positions.
- Array expressions accept field references and nested expressions. `$map` and
  `$filter` default to `$$this`; named `as` variables and `$reduce`'s
  `$$value`/`$$this` variables support dotted field paths.
- Array statistics accept array values or expression lists. `$median` requires
  a method; tests cover `$median` and `$percentile` with
  `method: 'approximate'`. `$minN` and `$maxN` omit null values, while `$topN`
  and `$bottomN` retain them. Ranking operators accept numeric directions or
  field-sort documents.
- `$hash` returns BinData and `$hexHash` returns uppercase hexadecimal; both
  support `md5`, `sha256`, and `xxh64` for strings or BinData. `$toUUID`
  returns BinData subtype 4. `$toObject` parses JSON object strings.
- `$similarityCosine`, `$similarityDotProduct`, and `$similarityEuclidean`
  accept two equal-length numeric/boolean arrays. Optional `{ vectors, score }`
  input requests normalized score output. `$rand` returns a value in `[0, 1)`.
- Date expressions accept `Date` values, field references, and nested
  expressions. Timezone-aware operators accept IANA timezone names, `UTC`, or
  fixed offsets such as `+05:30`. Date construction, arithmetic, formatting,
  conversion, calendar-part, and ISO-week-part operations evaluate after
  candidate documents load.
- Numeric and trigonometric expressions accept field references and nested
  expressions, propagate null or missing operands, and reject invalid types.
  `$round` and `$trunc` accept an optional decimal place.
- Set expressions use deep value equality, remove duplicate values from their
  result sets, and support nested expressions as operands.
- `$and` accepts an array of query expressions and matches only when every expression matches.
- `$nor` accepts a non-empty array and matches when no clause matches.
- `$ne` checks scalar membership in arrays and exact arrays, including nested array elements. Queries containing `$ne` scan unless a safe exact `_id` lookup is available.
- `$all` requires an array operand and matches when every operand matches the field. It supports scalar and array fields, nested arrays, dotted paths, embedded documents, and `$elemMatch` operands. Empty operands match nothing; invalid operands throw.
- `$all` is evaluated after document load. Indexed companion fields can narrow candidates and indexed sort order can reduce loads with `limit`.
- `$size` matches arrays by exact length. Its operand must be a non-negative integer; it supports dotted paths and `$not`, but scalar, null, object, and missing values do not match.
- `$size` is evaluated after document load. Use indexed companion fields to narrow candidates.
- `$mod` accepts exactly `[divisor, remainder]` with finite numbers and a non-zero divisor. It truncates numeric operands and field values toward zero, matches numeric scalars and immediate numeric array elements, and ignores other values.
- Compound indexes can apply `$mod` to complete final-field values before document load. Otherwise `$mod` is evaluated after document load; use indexed companion fields to narrow candidates.
- `$elemMatch` requires an object operand and matches when one array element satisfies all scalar or embedded-document criteria. It is evaluated after document load; use indexed companion fields to narrow candidates.
- `$type` accepts supported type aliases, numeric type codes, or a non-empty array of those values. It matches scalar values and immediate array elements, supports dotted paths and `$not`, and distinguishes null from missing values.
- `$type` is evaluated after document load. Use indexed companion fields to narrow candidates.
- `$regex` accepts string patterns or `RegExp` values. `$options` supports `i`, `m`, `s`, and `x`; inline `i` case toggles are supported. Matching applies only to strings and immediate string elements of arrays.
- `$regex` and direct `RegExp` values can use matching single-field, compound lookup-key, and compound final-field indexes. Unindexed regex predicates are evaluated after document load.
- `$not` supports other supported field operators, including `$regex` and direct `RegExp` values.
- Unsupported query operators throw `MongoNotImplementedError` before document
  loading. Explain mode reports them as unimplemented with
  `appliedAt: 'notApplied'`. This includes bitwise, `$jsonSchema`, `$where`,
  and geospatial query operators.
- Bitwise and geospatial features are out of scope in all forms, including
  query, expression, update, and aggregation operators.
- `$jsonSchema`, currently rejected BSON operations, Queryable Encryption,
  text-search indexes and `$text`, `$meta`, `$sampleRate`, `$toHashedIndexKey`,
  and other specialized prerequisites are potential 3.0 targets, not
  commitments.
- `$where`, the `$function` expression, and the `$accumulator` accumulator are
  out of scope because user-supplied JavaScript creates security and
  denial-of-service risks, including if aggregation support is added.
- Rewrite bitwise permission filters as explicit capability fields. For
  example, replace `{ permissions: { $bitsAllSet: 5 } }` with
  `{ canRead: true, canApprove: true }`, then consider a compound index such as
  `{ canRead: 1, canApprove: 1 }` for repeated queries.
- A named-permission array is another supported shape:
  `{ permissionNames: { $all: ['read', 'approve'] } }`. `$all` runs after
  document load, so use indexed companion filters for bounded reads and design
  array indexes carefully.

## Supported Update Operators

- `$set`
- `$setOnInsert` (applied only when `options.upsert` inserts a document)
- `$inc`, `$min`, `$max`, `$mul`, `$rename`, `$currentDate`, `$unset`, and `$push` (one appended value or `$each` with `$position`, `$sort`, and `$slice`)
- `$addToSet` (one unique value or `$each` with multiple unique values)
- `$pull` (removes all exact values or values matching a supported field-operator condition)
- `$pullAll` (removes all values exactly matching any value in an array operand)
- `$pop` (removes the first or last array element using `-1` or `1`)
- Dotted field paths and numeric array positions.
- Positional array updates: `$` updates the first query-selected element,
  `$[]` updates every element, and `$[identifier]` updates elements selected by
  `options.arrayFilters`.
- `arrayFilters` is supported by `updateOne`, `updateMany`, `findOneAndUpdate`,
  and `updateOne`/`updateMany` operations in `bulkWrite`.

## Supported Options

- `insertMany(documents, options?)`
  - `documents` must be a non-empty array
  - `options.ordered` defaults to `true`; `false` continues after duplicate-key errors
  - `options.explain`
- `bypassDocumentValidation: true` is unsupported on write options and throws
  `MongoNotImplementedError` before the operation. `false` is ignored.
- `bulkWrite(operations, options?)`
  - operations must be a non-empty array
  - supported operations: `insertOne`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, and `deleteMany`
  - `options.ordered` defaults to `true`; `false` continues after errors
  - result aggregates inserted, matched, modified, deleted, and upserted counters
  - partial results and indexed `writeErrors` are available on `MongoBulkWriteError`
- `find(query, options?)`
  - `options.sort`
  - `options.skip`
  - `options.limit`
  - `options.hint` accepts an existing index name or key pattern
  - `{ $natural: 1 }` forces a forward collection scan; `{ $natural: -1 }`
    forces a reverse collection scan
  - `options.projection`
    - inclusion/exclusion with boolean or nonzero numeric inclusion values
    - computed fields using supported expression operators
    - nested object or dotted paths
    - dotted paths preserve embedded-document and array shape
    - array projections: `$slice`, `$elemMatch`, and positional `field.$`
  - `options.batchSize`
  - `maxTimeMS(value)` accepts zero or a positive 32-bit integer.
  - `addCursorFlag(flag, value)` accepts `tailable`, `oplogReplay`, `noCursorTimeout`, `awaitData`, `exhaust`, and `partial`; these are cursor modifiers and do not change S3 storage behavior.
  - Cursor consumption methods: `next`, `tryNext`, `toArray`, `hasNext`, `forEach`, `stream`, `close`, and async iteration.
  - Cursor state methods: `isClosed`, `isExhausted`, `bufferedCount`, `clone`, and `rewind`.
  - Cursor transformation/query methods: `map`, `project`, `count`,
    `batchSize`, `sort`, `skip`, `limit`, and `hint`.
  - `cursor.hint(...)` accepts the same values as `options.hint`; changing it
    after cursor initialization throws `MongoInvalidArgumentError`.
  - A hint that does not identify an existing index throws `MongoServerError`
    with code `2`.
  - Named/key-pattern hints are soft source anchors. They compose with safe
    AND/OR companion sources and combine with `sort` and `limit`; explain
    reports whether the anchored index contributed.
  - Example:
    ```typescript
    const fastest = await collection.find({ cuisine: 'Italian' })
      .hint({ prepMinutes: 1 })
      .sort({ prepMinutes: -1 })
      .limit(1)
      .toArray();
    ```
  - `cursor.explain(verbosity?)` executes the cursor query independently, defaults to `executionStats`, and does not consume or reposition the cursor.
  - Cursor query modifiers always apply in sort, skip, limit order.
  - Option and cursor-method forms execute lazily and share the same index plan and document-load path.
  - `stream()` is lazy and returns an object-mode Node.js `Readable` that consumes the remaining documents.
  - `clone()` creates a new uninitialized cursor with the same options. `rewind()` restarts the same cursor with its options intact.
- `findOne(query, options?)`
  - `options.sort`
  - `options.limit` accepted, but effective limit is always 1.
- `distinct(field, filter?)`
  - `filter` defaults to an empty filter.
  - Dotted paths traverse embedded documents and arrays of documents.
  - Missing fields are omitted; `null`, falsy values, and nested arrays remain distinct values.
  - One array level is flattened.
  - Indexed equality filters on the distinct field can complete without document loads.
- `updateOne(filter, update, options?)`
  - `options.upsert: true` inserts a document when no document matches; omitted/false does not insert.
  - `options.arrayFilters` selects array elements referenced by `$[identifier]` update paths.
  - `options.explain`
- `updateMany(filter, update, options?)`
  - Updates every matching document using the same update operators as `updateOne`.
  - `options.upsert: true` inserts one document when no document matches; `$setOnInsert` applies only to that insert.
  - `options.arrayFilters` selects array elements referenced by `$[identifier]` update paths.
  - A compound index fully covering the outer filter and array-filter fields can
    avoid loading documents that cannot be modified without adding separate
    index reads; unsupported or residual cases retain document filtering.
  - `options.explain`
- `findOneAndUpdate(filter, update, options?)`
  - Selects one match with optional `sort`, updates it, and returns it.
  - `returnDocument` is `before` by default or `after`.
  - Supports `projection`, `upsert`, `arrayFilters`, and `explain`.
  - An upsert returns `null` before insertion in default `before` mode, or the inserted document in `after` mode.
- `findOneAndReplace(filter, replacement, options?)`
  - Selects one match with optional `sort`, replaces it while preserving `_id`, and returns it.
  - Supports `projection`, `returnDocument`, `upsert`, and `explain`.
  - Upsert return behavior matches `findOneAndUpdate`.
- `findOneAndDelete(filter, options?)`
  - Selects one match with optional `sort`, deletes it, and returns the deleted snapshot.
  - Supports `projection` and `explain`.
- `replaceOne(filter, replacement, options?)`
  - Replaces the first matching document and preserves its `_id`.
  - The replacement must be a document, not an update-operator document.
  - `options.upsert` inserts the replacement when no document matches.
  - `options.explain` reports write costs.
- `deleteMany(filter, options?)`
  - Deletes every matching document.
  - Returns `acknowledged` and `deletedCount`.
  - `options.explain` reports write costs.

Upsert syntax:

```ts
await collection.updateOne(
  { email: 'person@example.com' },
  {
    $set: { status: 'active' },
    $setOnInsert: { createdAt: new Date().toISOString() }
  },
  { upsert: true }
);
```

`$setOnInsert` applies only when the upsert creates a document.

Positional array update syntax:

```ts
await collection.updateMany(
  { cuisine: 'Italian' },
  { $inc: { 'ratings.$[rating]': 1 } },
  { arrayFilters: [{ rating: { $gte: 8 } }] }
);
```

Use `$` for the first element selected by the query, `$[]` for every element,
or `$[identifier]` with a matching entry in `arrayFilters`.

Successful `insertMany` results include `acknowledged`, `insertedCount`, and
`insertedIds` keyed by input index. Duplicate-key failures throw
`MongoBulkWriteError` with error indexes and partial result.

`bulkWrite` executes each operation in input order when ordered:

```ts
await collection.bulkWrite([
  { insertOne: { document: { _id: 'recipe-1', title: 'Soup' } } },
  {
    updateMany: {
      filter: { status: 'draft' },
      update: { $set: { status: 'ready' } },
    },
  },
  { deleteOne: { filter: { _id: 'old-recipe' } } },
], { ordered: true });
```

Both update methods return `matchedCount`, `modifiedCount`, `upsertedCount`, and
`upsertedId` (`null` when no upsert occurred):

```ts
await collection.updateMany(
  { status: 'pending' },
  { $set: { status: 'active' } }
);
```

## Important Notes

- `$limit` is an option, not a query operator.
- Replacement-style update documents are not supported; use `$set`.
- If requested syntax is outside this surface, rewrite to the nearest supported Sengo form.