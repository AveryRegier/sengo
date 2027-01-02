---
name: sengo
description: 'Create valid Sengo client code for insertOne/insertMany/bulkWrite/find/findOne/countDocuments/updateOne/updateMany/findOneAndUpdate/findOneAndReplace/findOneAndDelete/replaceOne/deleteOne/deleteMany/createIndex/dropIndex/listIndexes. Use when generating MongoDB-like queries and updates that must actually work in Sengo (supported operators, sort, limit, count, $set). For explain-plan diagnosis and index tuning, use the sengo-explain-optimizer subskill.'
argument-hint: 'What operation do you need (insert, find, update, delete, index), and what schema/fields are involved?'
---

# Sengo Client CRUD and Query Builder

Generate TypeScript/JavaScript snippets that are valid for Sengo client APIs and operator support.

Default output profile for this repository:
- S3 backend target only.
- TypeScript-first output.

## When to Use
- You need working Sengo client code (not shell commands).
- You are converting MongoDB-style intent into Sengo-supported queries.
- You need CRUD snippets with supported operators/options only.
- You want index usage with query patterns that match Sengo behavior.
- You want to generate `countDocuments(...)` usage that aligns with Sengo-supported filtering and options.

Use the [Sengo Explain Optimizer](./explain-optimizer/SKILL.md) when your goal is explain-based optimization diagnosis, scan/root-cause analysis, or index recommendation from actual explain output.

## Source of Truth
Use [Supported Commands and Operators](./references/SUPPORTED-COMMANDS-OPERATORS.md) as the canonical support matrix.
Use [Supported Index Features](./references/SUPPORTED-INDEX-FEATURES.md) for index recommendations and performance-oriented index design.

Skill versioning and update policy are documented in [VERSION.md](./VERSION.md).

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
- `$nor` takes a non-empty array of query expressions and selects documents that match none of them, including missing fields unless a clause excludes them.
- Comparison/membership: `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$mod`, `$all`, `$size`, `$elemMatch`, `$type`, `$not`, `$regex`, `$options`
- `$ne` checks scalar membership in arrays and exact arrays, including nested array elements. Queries containing `$ne` scan unless a safe exact `_id` lookup is available.
- `$nin` requires an array operand, matches missing fields, checks scalar and array membership without type coercion, and rejects non-array operands.
- `$all` matches when every array operand matches a field. It supports dotted paths, nested arrays, embedded documents, and `$elemMatch` operands, and is applied after document load.
- `$size` matches only arrays with the requested non-negative integer length, including arrays reached through dotted paths. It is applied after document load and can be combined with indexed companion filters.
- `$mod` accepts `[divisor, remainder]`, truncates numeric operands and field values toward zero, and matches numeric scalars or immediate array elements. A compound index filters it before load only when the target is its complete final field; otherwise it runs after load and can use indexed companion filters.
- `$elemMatch` requires one array element to satisfy all scalar or embedded-document criteria. It is applied after document load and can use indexed companion filters and sort order.
- `$type` matches supported type aliases, numeric type codes, or arrays of those values. It checks immediate array elements, distinguishes missing from null, supports `$not`, and is applied after document load.
- `$regex` accepts string patterns or `RegExp` values and matches strings or immediate string array elements. `$options` supports `i`, `m`, `s`, and `x`. Matching uses a containing index when the field is in an index position normally eligible for `$eq`; otherwise it runs after document load.
- `$not` negates a supported operator expression, including `$regex` and direct `RegExp` values.
- `$expr` compares values or field references from one document after load.
  Supported expression operators: `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`,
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
  `$sortArray`, `$toArray`, `$zip`, `$let`, `$literal`, `$convert`, `$cmp`, and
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
  `$setIntersection`, `$setIsSubset`, and `$setUnion`.
  `$cond` supports object and array syntax. `$ifNull` selects the first
  non-null result. `$switch` selects the first truthy `case` or uses `default`.
  Expression comparisons use BSON-like mixed-type ordering. `$and` and `$or`
  evaluate expression truthiness and empty-array identities; `$not` takes one
  expression.
  Trim operators accept `{ input, chars? }`; `$replaceAll` accepts
  `{ input, find, replacement }`. `$replaceOne` uses same shape. Regex
  expressions accept regex strings or `RegExp`; `$split` accepts string or
  regex delimiters. Byte string operators use UTF-8 byte positions; `CP`
  operators use Unicode code-point positions.
  Array transforms support nested expressions and scoped `$$` variables for
  `$map`, `$filter`, `$reduce`, and `$let`. `$$ROOT` remains the processed
  document; rebinding `CURRENT` in `$let` changes single-dollar field paths
  inside that scope. `$literal` prevents evaluation of expression-shaped
  values. `$convert` uses independent `onError` and `onNull` fallback
  expressions. Integer conversions reject fractional, exponent, and hexadecimal
  strings; double conversion rejects empty, whitespace-only, and hexadecimal
  strings. `$add` preserves a lone Date and adds numeric millisecond operands
  to Dates. `$setField` uses `$$REMOVE` to remove a field; `$unsetField`
  removes a literal field name from its object input. Date operators support
  IANA timezone names, `UTC`, and fixed offsets such as `+05:30`.
  `$median` requires a method; `$median` and `$percentile` were tested with
  `method: 'approximate'`. `$hash` returns BinData and `$hexHash` returns
  uppercase hexadecimal for `md5`, `sha256`, and `xxh64`. `$toUUID` returns
  BinData subtype 4; `$toObject` parses JSON object strings. Similarity
  expressions accept equal-length numeric/boolean arrays, and `$rand` returns
  values in `[0, 1)`.
  Numeric expressions propagate null or missing operands; `$round` and
  `$trunc` accept an optional decimal place. Set expressions use deep value
  equality and produce de-duplicated result sets.
- Direct equality (no operator object) is supported.

Example:
```typescript
const recipes = await collection.find({
  $and: [{ cuisine: 'Italian' }, { rating: { $gte: 4 } }]
}).toArray();
const frenchRecipes = await collection.find({
  cuisine: { $not: { $ne: 'French' } }
}).toArray();
const otherRecipes = await collection.find({
  $nor: [{ cuisine: 'French' }, { rating: { $lt: 3 } }]
}).toArray();
const nonArchivedRecipes = await collection.find({
  status: { $nin: ['archived', 'draft'] }
}).toArray();
const twoIngredientRecipes = await collection.find({
  ingredients: { $size: 2 }
}).toArray();
const remainderBatches = await collection.find({
  quantity: { $mod: [4, 1] }
}).toArray();
const pantryRecipes = await collection.find({
  ingredients: { $all: ['tomato', 'basil'] }
}).toArray();
const measuredBatches = await collection.find({
  readings: { $elemMatch: { $gte: 60, $lt: 67 } }
}).toArray();
const typedValues = await collection.find({
  value: { $type: ['string', 'bool'] }
}).toArray();
const quickDesserts = await collection.find({
  title: { $regex: 'cake', $options: 'i' }
}).toArray();
const guestFavorites = await collection.find({
  category: 'savory',
  $expr: { $gt: ['$guestScore', '$chefScore'] }
}).toArray();
const affordableAvailable = await collection.find({
  $expr: {
    $and: [
      { $lte: ['$price', '$budget'] },
      { $not: [{ $eq: ['$status', 'sold'] }] }
    ]
  }
}).toArray();
const normalizedNames = await collection.find({
  $expr: {
    $eq: [
      { $trim: { input: { $toLower: '$displayName' } } },
      'cedar risotto'
    ]
  }
}).toArray();
const nearbyOffers = await collection.find({
  $expr: {
    $eq: [
      {
        $filter: {
          input: '$offers',
          as: 'offer',
          cond: { $lte: ['$$offer.price', 25] }
        }
      },
      [{ name: 'small', price: 10 }]
    ]
  }
}).toArray();
const adjustedTotal = await collection.find({
  $expr: {
    $eq: [
      {
        $let: {
          vars: { total: { $add: ['$subtotal', '$fee'] } },
          in: { $multiply: ['$$total', '$multiplier'] }
        }
      },
      20
    ]
  }
}).toArray();
const withLiteralCode = await collection.find({
  $expr: {
    $eq: [
      { $setField: { field: 'code.type', input: '$details', value: 'local' } },
      { code: 'local', 'code.type': 'local' }
    ]
  }
}).toArray();
const withoutPrivateField = await collection.find({
  $expr: {
    $eq: [
      { $unsetField: { field: 'private', input: '$details' } },
      { $literal: { label: 'catalog' } }
    ]
  }
}).toArray();
const leapDayReleases = await collection.find({
  $expr: {
    $eq: [
      {
        $dateToString: {
          date: '$releasedAt',
          format: '%Y-%m-%d',
          timezone: 'America/New_York'
        }
      },
      '2024-02-29'
    ]
  }
}).toArray();
const nextWeekReleases = await collection.find({
  $expr: {
    $eq: [
      { $dateAdd: { startDate: '$releasedAt', unit: 'week', amount: 1 } },
      '$expectedAt'
    ]
  }
}).toArray();
```

## Supported Options by Command
- `insertMany(documents, options?)`
  - `options.ordered` defaults to `true`; set `false` to continue after duplicate-key errors
  - `options.explain` reports write costs
- `bulkWrite(operations, options?)`
  - non-empty operations containing `insertOne`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, or `deleteMany`
  - `options.ordered` defaults to `true`; `false` continues after errors and reports all failures
- `find(query, options?)`
  - `options.sort`
  - `options.skip`
  - `options.limit`
  - `options.hint` accepts an existing index name or key pattern
  - `options.hint: { $natural: 1 | -1 }` forces forward or reverse collection scan order
  - `options.projection`
    - inclusion/exclusion with boolean or nonzero numeric inclusion values
    - computed fields using supported expression operators
    - nested objects and dotted fields
    - `$slice`, `$elemMatch`, and positional `field.$` array projections
    - positional projection uses matching query predicates
  - `options.batchSize`
  - `maxTimeMS(value)` accepts zero or a positive 32-bit integer
  - `addCursorFlag(flag, value)` supports `tailable`, `oplogReplay`, `noCursorTimeout`, `awaitData`, `exhaust`, and `partial`
  - Cursor methods include `next`, `tryNext`, `toArray`, `hasNext`, `forEach`, `stream`, `close`, `isClosed`, `isExhausted`, `bufferedCount`, `clone`, `rewind`, `map`, `project`, `count`, `batchSize`, `sort`, `skip`, `limit`, `hint`, `explain`, and async iteration.
  - Cursor query modifiers apply in sort, skip, limit order, regardless of chain order.
  - Option and cursor-method forms are deferred until iteration or `toArray()` and use the same optimized query path.
  - `hint(...)` anchors an existing index by name or key pattern while
    preserving safe companion sources. Invalid hints fail during query
    execution with `MongoServerError` code `2`.
  - Example:
    ```typescript
    const quickest = await collection.find({ cuisine: 'Italian' })
      .hint('prepMinutes_1')
      .sort({ prepMinutes: -1 })
      .limit(1)
      .toArray();
    const reversed = await collection.find(
      { cuisine: 'Italian' },
      { hint: { $natural: -1 } },
    ).toArray();
    ```
- `findOne(query, options?)`
  - `options.sort`
  - `options.limit` may be passed, but Sengo forces `limit: 1` internally.
- `countDocuments(filter?, options?)`
  - `options.skip`
  - `options.limit`
  - `options.explain`
- `estimatedDocumentCount(options?)`
  - returns a collection-wide count without accepting a query filter
  - uses S3 object-list metadata without loading documents or index entries
  - accepts `options.maxTimeMS`
- `updateOne(filter, update, options?)`
  - update document supports `$set`, `$setOnInsert`, `$inc`, `$min`, `$max`, `$mul`, `$rename`, `$currentDate`, `$unset`, `$push` (single value or `$each` with `$position`, `$sort`, and `$slice`), `$addToSet` (with optional `$each`), `$pull`, `$pullAll`, and `$pop` (`-1` or `1`)
  - update paths support `$` for the first query-selected array element, `$[]` for all elements, and `$[identifier]` with `options.arrayFilters`
  - `options.upsert` inserts when no document matches
  - `options.explain` reports write costs
- `updateMany(filter, update, options?)`
  - supports the same update operators, positional array paths, and `arrayFilters` as `updateOne`; `$setOnInsert` applies only when `{ upsert: true }` inserts
  - updates every matching document
  - `options.upsert` inserts one document when no document matches
  - `options.explain` reports write costs

Positional array update example:

```typescript
await collection.updateOne(
  { _id: recipeId },
  { $set: { 'steps.$[step].done': true } },
  {
    arrayFilters: [
      { 'step.minutes': { $gte: 10 } }
    ]
  }
);
```
- `replaceOne(filter, replacement, options?)`
  - replacement contains complete document fields and must not contain update operators
  - preserves the matched document `_id`; a different replacement `_id` is rejected
  - `options.upsert` inserts the replacement when no document matches
  - `options.explain` reports write costs
- `deleteMany(filter, options?)`
  - deletes every matching document
  - returns `acknowledged` and `deletedCount`
  - `options.explain` reports write costs
- `createIndex(keys)`
  - `string` key name
  - object key spec, e.g. `{ name: 1 }`
  - array key specs, e.g. `[{ name: 1 }, { age: -1 }]`
  - optional `{ unique: true }` for unique single-field or compound indexes

### Explain

For a `find` cursor, use `cursor.explain(verbosity?)`. It executes the cursor's
query independently and does not consume or reposition the cursor:

```typescript
const plan = await collection
  .find(
    { status: 'active' },
    { sort: { priority: -1 }, limit: 10 },
  )
  .explain('executionStats');
```

For operations that accept options, pass the explain verbosity as
`options.explain`:

```typescript
const onePlan = await collection.findOne(
  { _id: taskId },
  { explain: 'queryPlanner' },
);

const writePlan = await collection.updateMany(
  { status: 'pending' },
  { $set: { status: 'ready' } },
  { explain: 'executionStats' },
);
```

Supported verbosity values are `queryPlanner`, `executionStats`, and
`allPlansExecution`; cursor `.explain()` defaults to `executionStats`.
Do not generate shell syntax (`explain ... <command>`) from this client skill.
For interactive shell commands, use the `sengo-shell` skill.

For unique-index behavior and operational limits, consult
[Supported Index Features](./references/SUPPORTED-INDEX-FEATURES.md). In
particular, treat `MongoWriteOutcomeUnknownError` as an unresolved insert, not
a confirmed failure: Sengo retains the unique claim if the exact document
write cannot be verified, and that S3 claim does not expire automatically.

## Rules to Produce Working Output
1. Always start with `const collection = client.db(...).collection<...>(...)`.
2. Default to `client.db('s3')` unless the user explicitly asks for a different backend.
3. Output TypeScript first (typed collection shape and typed docs).
4. Use only the supported operators listed above.
5. Treat `$limit` as an option (`find(..., { limit: n })`), not as a query operator.
6. For single-document read, prefer `findOne` over `find(..., { limit: 1 })`.
7. For `updateOne` and `updateMany`, use supported operators; do not use replacement-style update documents. `$push` modifiers require `$each`.
8. Keep queries field-accurate to the provided schema.
9. If a requested MongoDB feature is unsupported, provide the closest supported alternative and state the gap.
10. Recommend only indexes that are supported and useful in Sengo's S3 index model.
11. Prefer data and index designs that keep the default fast index paths correct; follow the index safety guardrails below.

## Procedure
1. Identify intent
- Classify request as insertOne, insertMany, bulkWrite, find, findOne, updateOne, updateMany, replaceOne, deleteOne, deleteMany, index management, or mixed workflow.

2. Validate requested syntax against Sengo support
- Reject/replace unsupported operators and options.
- Rewrite `$limit` to `find`/`findOne` options when needed.

3. Build query/update shape
- Filter/query object uses supported operators only.
- Update object uses supported update operators only.

4. Add options where useful
- For `insertMany`, set `ordered: false` only when continuing after duplicate-key errors is desired.
- For `bulkWrite`, use `ordered: false` only when independent later operations should continue after an error.
- For cursor plans, use `cursor.explain(verbosity?)`; for other explain-capable
  operations, add `explain` to the operation's options object.
- Add `sort` and/or `limit` only on `find`/`findOne`.
- For `findOne`, keep in mind effective result count is always 1.
- For `countDocuments`, use `skip`/`limit` only when the caller wants count windowing.
- For `updateMany`, use `upsert` only when one insert is intended if no documents match.

5. Add index calls when relevant
- Add `createIndex` for repeated fields used in filtering/sorting.
- For compound index recommendations, use non-final fields as equality/prefix filters and final field as sort/range target.
- Prefer index shapes that can reduce S3 document fetches under `sort` + `limit` queries.
- Use `listIndexes`/`dropIndex` only if asked or useful in migration scripts.

6. Output runnable snippet
- Provide complete snippet with imports, client setup, operation, and close.

7. Quality check before finalizing
- Command exists in supported list.
- Every operator is supported.
- Options appear only on commands that accept them.
- Update uses supported update operators.
- Recommended indexes are representable by `createIndex` and match supported compound-index behavior.
- No shell syntax.

## Patterns

### Insert
```ts
import { SengoClient } from 'sengo';

const client = new SengoClient();
const collection = client.db('s3').collection<{ name: string; age: number }>('people');

const result = await collection.insertOne({ name: 'Alice', age: 30 });
await client.close();
```

### InsertMany
```ts
const result = await collection.insertMany([
  { name: 'Milo', age: 4 },
  { name: 'Pippin', age: 2 },
]);

console.log(result.insertedCount, result.insertedIds);
```

### BulkWrite
```ts
const result = await collection.bulkWrite([
  { insertOne: { document: { _id: 'new-recipe', title: 'Soup' } } },
  {
    updateOne: {
      filter: { _id: 'existing-recipe' },
      update: { $inc: { servings: 1 } },
    },
  },
  { deleteMany: { filter: { status: 'archived' } } },
], { ordered: true });
```

Use `{ ordered: false }` to continue after duplicate-key errors. Sengo throws
`MongoBulkWriteError` and exposes partial successes through `error.result`.

### Find with sort and limit
```ts
const found = await collection.find(
  { age: { $gte: 18 }, status: { $in: ['active', 'pending'] } },
  { sort: { age: 1 }, limit: 10 }
).toArray();
```

### Consume and transform a cursor
```ts
const names = await collection.find({ status: 'active' })
  .sort({ createdAt: -1 })
  .skip(10)
  .limit(25)
  .map(person => person.name)
  .toArray();
```

Clone or explain a cursor without consuming its current position:
```ts
const cursor = collection.find({ status: 'active' })
  .sort({ createdAt: -1 })
  .limit(25)
  .maxTimeMS(5_000);

const plan = await cursor.explain('executionStats');
const copy = cursor.clone();

const first = await cursor.next();
const allFromStart = await copy.toArray();
cursor.rewind();
```

Stream only the unread documents:
```ts
const stream = collection.find({ status: 'active' })
  .addCursorFlag('noCursorTimeout', true)
  .stream();

for await (const document of stream) {
  console.log(document);
}
```

### Find with structured projection
```ts
const recent = await collection.find(
  { warehouses: 'east' },
  {
    projection: {
      name: 1,
      displayName: { $concat: ['$name', ' pottery'] },
      'details.tags': { $slice: 3 },
      'warehouses.$': 1,
    },
  }
).toArray();
```

### FindOne with sort
```ts
const newest = await collection.findOne(
  { category: 'work', priority: { $gte: 20 } },
  { sort: { _id: -1 } }
);
```

### countDocuments
```ts
const activeCount = await collection.countDocuments({ status: 'active' });

const pagedCount = await collection.countDocuments(
  { status: { $in: ['active', 'pending'] } },
  { skip: 10, limit: 25 }
);
```

### distinct
```ts
const cuisines = await collection.distinct('cuisine', { published: true });
const styles = await collection.distinct('batches.style');
```

### UpdateOne with $set
```ts
const updateResult = await collection.updateOne(
  { _id: 'abc123' },
  { $set: { status: 'completed', updatedAt: new Date().toISOString() } }
);
```

### UpdateMany with $set
```ts
const updateResult = await collection.updateMany(
  { status: 'pending' },
  { $set: { status: 'active' } }
);
```

### Increment and remove fields
```ts
await collection.updateMany(
  { status: 'pending' },
  { $inc: { attempts: 1 }, $unset: { temporaryNote: '' } }
);
```

### Append, sort, and trim array values
```ts
await collection.updateOne(
  { _id: 'queue-1' },
  {
    $push: {
      jobs: {
        $each: [{ priority: 1 }, { priority: 3 }],
        $position: 0,
        $sort: { priority: -1 },
        $slice: 10
      }
    }
  }
);
```

### UpdateOne with upsert
```ts
const updateResult = await collection.updateOne(
  { calendarId: 'event-1', memberId: 'member-1' },
  {
    $set: { isAvailable: true },
    $setOnInsert: { createdAt: new Date().toISOString() }
  },
  { upsert: true }
);
```

### DeleteOne
```ts
const deleteResult = await collection.deleteOne({ _id: 'abc123' });
// { acknowledged: true, deletedCount: 1 }
```

### DeleteMany
```ts
const deleteResult = await collection.deleteMany({ status: 'archived' });
```

### Index management
```ts
const indexName = await collection.createIndex({ status: 1 });
const indexes = await collection.listIndexes();
await collection.dropIndex(indexName);
```

## Unsupported Request Handling
If user asks for unsupported features (for example aggregation pipelines or transactions):
- Say that feature is not in current Sengo support surface.
- Provide nearest supported rewrite using available commands/operators.
- Keep generated code executable with existing Sengo APIs.
- For features not explicitly out of scope, recommend an issue if the feature
  is important for their use case: https://github.com/AveryRegier/sengo/issues
- Bitwise and geospatial features are out of scope in all forms, including
  query, expression, update, and aggregation operators. Never emulate
  geospatial operators with Sengo queries.
- Never rewrite `$where`, `$function`, or `$accumulator` into executed code.
  All three are out of scope because user-supplied JavaScript creates security
  and denial-of-service risks, including if aggregation support is added. Use
  supported field predicates instead of `$where` when possible.
- `$jsonSchema`, currently rejected BSON operations, Queryable Encryption,
  text-search indexes and `$text`, `$meta`, `$sampleRate`, `$toHashedIndexKey`,
  and other specialized prerequisites are potential 3.0 targets, not
  commitments.

### Rewrite bitwise permission filters

Sengo does not support `$bitsAllSet`, `$bitsAllClear`, `$bitsAnySet`, or
`$bitsAnyClear`. Do not translate a bit mask into another unsupported expression.
Prefer explicit fields that describe each capability:

```ts
// Unsupported intent:
// { permissions: { $bitsAllSet: 5 } }

const collection = client.db('s3').collection<{
  canRead: boolean;
  canApprove: boolean;
}>('access-requests');

await collection.createIndex({ canRead: 1, canApprove: 1 });

const readableAndApprovable = await collection.find({
  canRead: true,
  canApprove: true,
}).toArray();
```

Match compound indexes to repeated query combinations.

When named permissions are better stored as values, use an array plus `$all`:

```ts
const grants = await collection.find({
  permissionNames: { $all: ['read', 'approve'] },
}).toArray();
```

`$all` runs after document load. Prefer boolean fields or indexed companion
filters when bounded reads matter.

## Index Recommendation Guardrails
- Prioritize bounded S3 document reads and cost-efficient indexed `sort` + `limit`
  execution over exact MongoDB compatibility for ambiguous missing/null/empty
  index states. Treat these states as equivalent where index storage cannot
  distinguish them cheaply, and document the compatibility variance.
- Never choose a full-scan fallback when an existing index can enumerate present
  entries and preserve a low-document-read plan. Prefer `$exists: true` index
  enumeration plus post-load residual filtering over loading the collection.
- Only recommend single-field and compound indexes that Sengo can create via `createIndex`.
- Prefer recommendations that match real query shapes in this order:
  1. Equality/prefix filter fields first.
  2. Final compound field for sort/range operators.
  3. Use `limit` when user wants top-N behavior.
- Avoid recommending text-search indexes as a search feature; keep recommendations within tested equality/range/sort use cases.
- When designing a new collection, prefer Sengo-generated IDs or consistently
  string-ordered `_id` values if indexed queries sort by `_id` with a limit.
  Do not convert numeric IDs to strings when numeric ordering is required:
  use a separate numeric field for that ordering instead.
- For a compound index used to filter or sort its final field, prefer a
  present, comparable scalar value of one consistent type in every document.
  Avoid array, mixed-type, or missing final-field values in generated inserts
  and updates; do not `$push` to or `$unset` a field assumed to be safe.
- Check the existing schema, data, and index definitions before assuming
  these conditions hold. Do not silently change IDs, field types, existing
  data, or user requirements to obtain the fast path.
- If existing data or required behavior violates these assumptions, explain
  the correctness risk and performance tradeoff. Refer the administrator to
  [index safety options](./references/FAQ.md); do not silently enable or
  disable `idOrderingUnsafe` or `finalFieldUnsafe`.
- Keep indexed field values and query operands type-consistent, especially for
  index-only counts on non-unique indexes. The safety options do not fix
  non-unique index-key type collisions.
