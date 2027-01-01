# Sengo Client

Sengo is an open-source, clean-room MongoDB-like client for Node.js backed by
AWS S3. It targets applications that need familiar document operations without
paying for an always-on database process.

## Motivation

There is no provisioned database or minimum compute charge. In an idle
serverless application, the database cost is S3 storage only; document and
index operations are billed when the application uses them. This makes S3
practical for nonprofits, volunteer organizations, internal tools, prototypes,
and other intermittent workloads.

The first production use served about 30 users across six collections and
usually cost less than $1/month.

## Performance model

Sengo minimizes the expensive S3 work: full document GETs. It uses lazy cursor
iteration, compound and unique indexes, multikey membership, multi-index AND
intersection and OR union, exact ordered streaming, and demand-bounded
sort/limit loading. Build-time statistics rank safe plans but never weaken
candidate correctness.

Explain mode reports estimated and actual S3 cost, and the optimizer contract
is guarded by deterministic request-count scenarios.

## API surface

- MongoDB-like insert, read, update, replace, delete, and bulk operations
- Query expressions, projection, cursors, sort, skip, limit, and hints
- `$natural` scans when scan order is explicitly required
- Compound, unique, and multikey indexes
- Explain for plan selection, execution cost, expressions, cache, and writes
- Memory backend for local development plus AWS S3 for deployment

Sengo is intentionally a supported subset, not a MongoDB server replacement.
See [Supported Commands and Operators](../docs/SUPPORTED-COMMANDS-OPERATORS.md),
[Index Design](../docs/INDEX-DESIGN.md), and
[Sengo Design Decisions](../docs/SENGO-DESIGN-DECISIONS.md).

## Getting Started
1. Install dependencies:
   ```sh
   npm install
   ```
2. Verify the project:
   ```sh
   npm run verify
   ```

## Usage Example

```typescript
import { SengoClient } from 'sengo';

const client = new SengoClient();
const collection = client.db().collection('animals');

// Insert a document
const insertResult = await collection.insertOne({ name: 'fuzzy', kind: 'cat' });
console.log('Inserted ID:', insertResult.insertedId);

// Insert multiple documents
const bulkInsertResult = await collection.insertMany([
  { name: 'Milo', kind: 'cat' },
  { name: 'Pippin', kind: 'rabbit' },
]);
console.log('Inserted count:', bulkInsertResult.insertedCount);

// Find a document by _id
const found = await collection.findOne({ _id: insertResult.insertedId });
console.log('Found:', found);
```

For S3 performance scenarios:

```sh
npm run test:optimizer
npm run test:optimizer:report
```

## License
Apache 2.0
