# Sengo Monorepo

This repository contains:

- **client/**: The Sengo MongoDB-like client library (TypeScript, Node.js) ([client/README.md](client/README.md))
- **shell/**: An interactive shell for using the Sengo client ([shell/README.md](shell/README.md))

## Motivation
Sengo is designed for small, cost-sensitive applications. It uses AWS S3 for document storage and works well in an AWS Node.js Lambda. Included is a local shell that can be used to help support your applications.

It is ideal for apps with infrequent use (e.g., volunteer orgs, occasional data entry) and aims for near-zero storage costs when idle.

The first application sengo was used for has about 30 users, who each use it a few times a month. The application is of moderate complexity with 6 collections. The monthly costs are typically less than a $1 and has never exceeded
the $10/month cost goal.

# Features
Sengo supports 
* Efficient search and retrieval via a flexible, document-based indexing system. See [docs/INDEX-DESIGN.md](./docs/INDEX-DESIGN.md). 
* Compound and unique indexes.
* Explain mode.
* Is compatible with a subset of MongoDB syntax, so you can easily switch to it as your needs grow.
* All the basic CRUD operations and logical expressions are supported.

Sengo targets MongoDB-compatible client behavior while preserving its S3 cost
model. Intentional incompatibilities are architectural contracts, not parity
backlog; see [Sengo Design Decisions](docs/SENGO-DESIGN-DECISIONS.md).


## Getting Started

1. **Install dependencies for all packages:**

   ```sh
   npm install
   ```

2. **Build all packages:**

   ```sh
   npm run build
   ```

3. **Clean all build outputs:**

   ```sh
   npm run clean
   ```

4. **Start the interactive shell:**

   ```sh
   npm start
   ```

   This will launch the shell in the `shell` package.

## Running the Sengo Shell CLI

After installing dependencies, you can launch the interactive Sengo shell directly using:

```sh
npx sengo
```

Or, if installed globally:

```sh
sengo
```

This will start the shell and allow you to connect to a memory or S3-backed repository, run commands, and interact with your data.

For more details, see [shell/README.md](shell/README.md).

For operational questions, see the [FAQ](docs/FAQ.md).

## Testing

Run `npm test`, `npm run verify`, or `npm run coverage` from the repository
root. Logger output is suppressed by default; logged programming errors such
as undefined dereferences and compilation failures still fail the test.
Expected errors, including invalid JSON input, remain suppressed.
Use `npm run test:debug`, `npm run verify:debug`, or `npm run coverage:debug`
to show logger output while retaining the error guard. The corresponding
workspace scripts are also available, and `vitest --mode debug` enables logs
when invoking Vitest directly.

## Usage

- To use the shell interactively:

  ```sh
  cd shell
  npm start
  ```

- To use the client library, see `client/README.md` for details.

## Supported Client Features

Sengo gives you a MongoDB-like programming model for common application workflows, with data stored in S3.

What you can do today:

- Insert one or many documents with `insertOne` and `insertMany`
- Query documents with `find` and `findOne`
- Count matching documents with `countDocuments`
- Update a single document with `updateOne` using `$set`
- Update all matching documents with `updateMany` using `$set`
- Delete a single document with `deleteOne`
- Delete all matching documents with `deleteMany`
- Create, list, and drop indexes with `createIndex`, `listIndexes`, and `dropIndex`
- Sort and limit query results using query options

Supported query operators:

- Logical: `$or`
- Comparison/membership: `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`
- Direct field equality: for example `{ status: 'active' }`

See [Supported Commands and Operators](docs/SUPPORTED-COMMANDS-OPERATORS.md) for
tested compatibility boundaries and recommended rewrites.

### Generic Query Examples

```ts
import { SengoClient } from 'sengo';

type Order = {
   customerId: string;
   status: 'new' | 'processing' | 'shipped';
   total: number;
   createdAt: string;
};

const client = new SengoClient();
const orders = client.db('s3').collection<Order>('orders');

// Insert
await orders.insertOne({
   customerId: 'cust-123',
   status: 'new',
   total: 149.99,
   createdAt: new Date().toISOString(),
});

// Insert multiple documents
const bulkInsertResult = await orders.insertMany([
   { customerId: 'cust-456', status: 'new', total: 89.99, createdAt: new Date().toISOString() },
   { customerId: 'cust-789', status: 'new', total: 120, createdAt: new Date().toISOString() },
]);

// Find with operators + sort + limit
const recentHighValue = await orders.find(
   {
      status: { $in: ['new', 'processing'] },
      total: { $gte: 100 },
   },
   {
      sort: { createdAt: -1 },
      limit: 20,
   }
).toArray();

// Find one
const oneOrder = await orders.findOne({ customerId: 'cust-123' }, { sort: { createdAt: -1 } });

// Count matching documents
const processingCount = await orders.countDocuments({ status: 'processing' });

// Count with skip/limit windowing
const recentWindowCount = await orders.countDocuments(
   { status: { $in: ['new', 'processing'] } },
   { skip: 5, limit: 10 }
);

// Explain countDocuments execution
const countExplain = await orders.countDocuments(
   { status: 'processing' },
   { explain: 'executionStats' }
);

// Update one with $set
await orders.updateOne(
   { customerId: 'cust-123', status: 'new' },
   { $set: { status: 'processing' } }
);

// Update every matching document with $set
await orders.updateMany(
   { status: 'processing' },
   { $set: { status: 'shipped' } }
);

// Delete one
await orders.deleteOne({ customerId: 'cust-123', status: 'shipped' });

// Delete all matching documents
await orders.deleteMany({ status: 'cancelled' });

await client.close();
```

## Explain mode

Sengo supports explain output on read and write calls to help you understand plan selection, index usage, scan fallback, unsupported predicates, and write cost.

### Explain modes

Use the `explain` option on supported operations with one of these values:

- `queryPlanner`: shows the chosen winning plan and rejected candidates
- `executionStats`: shows the winning plan plus read/write cost, timings, cache stats, and expression placement
- `allPlansExecution`: includes the winner and rejected plan details in the same output shape

### Example

```ts
const result = await orders.find(
  { status: 'active', priority: { $gte: 10 } },
  {
    sort: { priority: -1 },
    limit: 25,
    explain: 'executionStats'
  }
);

console.log(result.queryPlanner?.winningPlan);
console.log(result.executionStats?.stage);
console.log(result.executionStats?.indexSortLimitOptimization);
console.log(result.executionStats?.expressionStats);
```

### What explain helps you answer

- Did the query use an index or fall back to a collection scan?
- Was a sort or limit applied after document load instead of in index order?
- Did a query expression run in index space or only after load?
- Was a MongoDB-like operator unsupported in Sengo?
- How many index files were touched during a write?

When explain shows a scan or post-load sort/limit, it is a strong indicator that a new index may help. See the index guidance below for safe recommendations.

## How Indexes Work (And Why They Matter)

In S3-backed systems, the expensive part of a query is usually loading full document files. Indexes help reduce those reads.

### Indexes you can create

- Single-field index, for frequent filters on one field:
   - `createIndex({ status: 1 })`
- Compound index, for filter + sort patterns:
   - `createIndex({ customerId: 1, createdAt: -1 })`

### Practical rule for compound indexes

- Put equality/filter fields first.
- Put the main sort or range field last.

This lets Sengo use index ordering more effectively, especially for top-N queries (`sort` + `limit`).

### Creating unique indexes

Unique-index creation scans and backfills existing documents, so it is not
safe to run while other clients are writing to the collection. Pause writes
until `createIndex` completes, then restart or recreate application clients
before resuming writes. Stores cache index metadata and do not automatically
discover an index created later by a separate admin client. See
[docs/SUPPORTED-INDEX-FEATURES.md](docs/SUPPORTED-INDEX-FEATURES.md) for details.

If a document PUT times out, Sengo checks only that document's S3 key. When
the result remains uncertain, it throws `MongoWriteOutcomeUnknownError` and
retains the unique claim to avoid allowing a duplicate. Claims are durable S3
objects: they do not expire when a Lambda invocation ends, and stale claims
are not automatically repaired. Treat this as an unresolved result rather
than a confirmed failure.

### Generic Index Example

```ts
import { SengoClient } from 'sengo';

type Event = {
   accountId: string;
   severity: 'info' | 'warn' | 'error';
   timestamp: number;
   message: string;
};

const client = new SengoClient();
const events = client.db('s3').collection<Event>('events');

// Index for account-scoped timelines
await events.createIndex({ accountId: 1, timestamp: -1 });

// Query pattern aligned with that index
const latest = await events.find(
   { accountId: 'acct-42', severity: { $in: ['warn', 'error'] } },
   { sort: { timestamp: -1 }, limit: 50 }
).toArray();

await client.close();
```

For deeper technical details and test-backed support matrices, see:

- [docs/SUPPORTED-COMMANDS-OPERATORS.md](docs/SUPPORTED-COMMANDS-OPERATORS.md)
- [docs/SUPPORTED-INDEX-FEATURES.md](docs/SUPPORTED-INDEX-FEATURES.md)

## Copilot Skill for Client Users

The `sengo` skill is intended for projects that consume Sengo, not just this monorepo.

### Install into a consumer project

From this repository, run:

```sh
npm run install-client-skill -- <path-to-consumer-project>
```

This copies the skill to:

`<consumer-project>/.github/skills/sengo/`

If you run the command without a path, it installs to the current working directory.

### What gets installed

- `SKILL.md`
- `references/SUPPORTED-COMMANDS-OPERATORS.md`
- `references/SUPPORTED-INDEX-FEATURES.md`
- `VERSION.md`
- bundled subskill folders under `sengo/` (currently includes `explain-optimizer/`)

The installer also validates that bundled subskills were copied and prints their discovered skill names.

### Using the installed skills

- Use `/sengo` for Sengo client CRUD/query code generation, including `countDocuments`.
- For explain-driven index tuning, ask `/sengo` to use the `sengo-explain-optimizer` workflow.
- Typical pattern:
   1. Generate query/index code with `/sengo`.
   2. Run the query with `explain: 'executionStats'`.
   3. Feed the explain result back to `/sengo` and request the explain-optimizer flow for index recommendations.

### Updating skill versions in consumer projects

1. Re-run the install command against the consumer project.
2. Review `VERSION.md` in the target project to confirm the installed version.
3. Re-test a few prompts in the consumer project:
   - insert
   - find/findOne with sort/limit
   - updateOne with `$set`
   - index recommendations

---

For more information, see the individual [client/README.md](client/README.md) and [shell/README.md](shell/README.md) files in each package.
