---
description: 'Warn when generating Sengo client code that uses unsupported MongoDB operators/features; rewrite to supported Sengo syntax. Use when prompts involve queries, updates, filters, sorting, limits, or index recommendations.'
applyTo: '**/*.{ts,js,md}'
---

# Sengo Unsupported Mongo Operator Guard

For generated Sengo client code, validate operator and command support before finalizing output.

## Allowed Query Operators
- `$and`, `$or`, `$nor`
- `$expr` with `$eq`, `$gt`, `$gte`, `$cond`, `$ifNull`, `$switch`, `$multiply`,
  `$sum`, `$add`, `$subtract`, `$divide`, `$mod`, `$abs`, array operators, and
  the supported string conversion/expression operators
- `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$mod`, `$all`, `$size`, `$elemMatch`, `$type`, `$not`, `$regex`, `$options`
- direct field equality (for example `{ status: 'active' }`)

## Allowed Update Operators
- `$set`
- `$setOnInsert` with `updateOne(..., { upsert: true })` or `updateMany(..., { upsert: true })`
- `$inc`, `$min`, `$max`, `$mul`, `$rename`, `$currentDate`, `$unset`, and `$push` (single value or `$each` with `$position`, `$sort`, and `$slice`)
- `$addToSet`, including `$each`
- `$pull`, with exact values or supported field-operator conditions
- `$pullAll`, with an array of exact values to remove
- `$pop`, with `-1` for the first element or `1` for the last element

## Allowed Update Options
- `updateOne(filter, update, { upsert, explain })`
- `updateMany(filter, update, { upsert, explain })`

## Allowed Insert Options
- `insertMany(documents, { ordered, explain })`

## Allowed Query Options
- `find(..., { sort, limit })`
- `findOne(..., { sort })` and note that Sengo forces `limit: 1` internally

## Guard Behavior
1. If a prompt/code sample uses unsupported Mongo operators or features, emit a clear warning and provide a working Sengo rewrite.
2. Never present unsupported syntax as valid Sengo code.
3. Treat `$limit` as a query option, not as a query operator.
4. For updates, reject replacement-style update docs and use supported update operators.
5. Keep index recommendations within tested Sengo capabilities.

## Common Unsupported Features to Flag
- Aggregation pipeline stages (`$match`, `$group`, `$project`, `$lookup`, etc.)
- Unsupported logical/query operators not listed above
- Unsupported update operators and modifiers other than supported `$push` modifiers
- Transactions

## Source References
- Query/command support: [docs/SUPPORTED-COMMANDS-OPERATORS.md](../../docs/SUPPORTED-COMMANDS-OPERATORS.md)
- Index recommendation constraints: [docs/SUPPORTED-INDEX-FEATURES.md](../../docs/SUPPORTED-INDEX-FEATURES.md)