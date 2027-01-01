# Sengo: a low-cost S3 database for Node.js

Sengo is an open-source, clean-room implementation of a useful subset of the
MongoDB Node.js client backed by AWS S3. It is designed for serverless
applications whose usage is intermittent and whose database bill matters.

There is no database server or always-on compute tier to keep warm. Idle cost is
the S3 storage itself and no S3 request is made unless application code runs.
That makes Sengo a practical fit for nonprofit tools, volunteer systems,
community services, occasional data entry, prototypes, and other workloads
that need a familiar document API without paying for an idle database instance.

Sengo is not a drop-in MongoDB server. It intentionally supports a tested,
documented subset and makes S3-specific design decisions where full MongoDB
parity would create scans or extra requests. See
[Supported Commands and Operators](docs/SUPPORTED-COMMANDS-OPERATORS.md) and
[Sengo Design Decisions](docs/SENGO-DESIGN-DECISIONS.md).

The first application Sengo was used for served about 30 users, each active a
few times per month, across six moderately complex collections. Its monthly
AWS cost was typically under $1 and stayed below the project's $10/month goal.

This repository contains:

- **client/**: the TypeScript/Node.js S3 and memory-backed client
  ([client/README.md](client/README.md))
- **shell/**: an interactive operations and development shell
  ([shell/README.md](shell/README.md))

## Why Sengo

- **Cheap when busy, essentially free while idle or unused:** no provisioned
  database process or minimum capacity; S3 storage still incurs its normal low
  cost.
- **Performance measured in S3 work:** indexes, lazy cursors, AND/OR candidate
  intersection, ordered streaming, and demand-bounded sort/limit paths reduce
  document GETs and memory.
- **MongoDB-like developer workflow:** common CRUD, query/update operators,
  projections, cursors, compound/unique indexes, bulk operations, and explain.
- **Cost visibility:** explain and deterministic S3 scenarios expose candidate
  counts, document GETs, index reads, list operations, estimates, and actuals.
- **Portable path upward:** start with S3-backed Sengo, move to MongoDB when the
  workload grows beyond Sengo's tested subset.

Sengo's priority is real S3 cost for practical nonprofit workloads, not
claiming MongoDB feature parity. Correctness and bounded request cost take
precedence over adding an expensive abstraction.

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

## Supported Client Surface

Sengo provides a MongoDB-like programming model for common application
workflows, with documents stored in S3.

What you can do today:

- Insert: `insertOne`, `insertMany`, and `bulkWrite`
- Read: lazy cursors, `find`, `findOne`, `countDocuments`,
  `estimatedDocumentCount`, and `distinct`
- Query windows: projection, sort, skip, limit, batch size, hints, `$natural`
- Update: `updateOne`, `updateMany`, `findOneAndUpdate`, and supported update
  operators including `$set`, `$inc`, `$unset`, `$push`, `$addToSet`, `$pull`,
  and others
- Replace/delete: `replaceOne`, `findOneAndReplace`, `findOneAndDelete`,
  `deleteOne`, and `deleteMany`
- Indexes: single, compound, unique, multikey, list, drop, and maintenance
- Explain: query plans, execution counters, index estimates, expression
  placement, cache use, and write cost

The supported query language includes logical combinations, equality and
comparison, membership, presence, shape, regex, and a documented subset of
`$expr`.

See [Supported Commands and Operators](docs/SUPPORTED-COMMANDS-OPERATORS.md)
for the exact tested surface and recommended rewrites.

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

Sengo explain output is built for an S3 cost model: it shows why a plan won,
which indexes contributed, how candidate sets were intersected or unioned, and
what the query actually loaded.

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
- Which indexes participated in an AND intersection or OR union?
- Was a sort or limit served incrementally from exact index order, or after
  document load?
- Did a query expression narrow candidates, prove a result, or require
  post-load verification?
- Was a MongoDB-like operator unsupported in Sengo?
- How many document GETs, index reads, lists, and index writes occurred?

When explain shows a scan or post-load sort/limit, it is a strong indicator that a new index may help. See the index guidance below for safe recommendations.

## How Indexes Work (And Why They Matter)

In S3-backed systems, loading full document files is usually the expensive
part of a query. Sengo's optimizer treats candidate correctness and request
cost separately: statistics rank only already-safe plans. Multiple indexes can
intersect for AND, union for OR, and stream verified results on demand.

### Indexes you can create

- Single-field index, for frequent filters on one field:
   - `createIndex({ status: 1 })`
- Compound index, for filter + sort patterns:
   - `createIndex({ customerId: 1, createdAt: -1 })`

For S3 cost-focused behavior, current implementation details, and explicit
tradeoffs, see [Index Design](docs/INDEX-DESIGN.md).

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
