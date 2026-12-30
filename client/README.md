# Sengo

Sengo is an open source clean room implementation of a useful subset of the MongoDB client for Node.js, using AWS S3 as a backend for document storage.

## Motivation
Sengo is designed for small, cost-sensitive applications. It uses AWS S3 for document storage and works well in an AWS Node.js Lambda. It is ideal for apps with infrequent use (e.g., volunteer orgs, occasional data entry) and aims for near-zero storage costs when idle. Sengo supports efficient search and retrieval via a flexible, document-based indexing system. See [docs/INDEX-DESIGN.md](../docs/INDEX-DESIGN.md) for details on the indexing feature design and future plans.

The first application sengo was used for has about 30 users, who each use it a few times a month. The application is of moderate complexity with 6 collections. The monthly costs are typically less than a $1 and has never exceeded
the $10/month cost goal.

## Features
- MongoDB-like API for document operations
   - Supports all the CRUD operations and equality expressions, $limit
   - Supports compound and unique indexes
   - Explain mode
- AWS S3 as the storage backend
- Written in TypeScript for Node.js

See [Supported Commands and Operators](../docs/SUPPORTED-COMMANDS-OPERATORS.md)
for the supported surface and explicit out-of-scope features.

## Getting Started
1. Install dependencies:
   ```sh
   npm install
   ```
2. Build the project:
   ```sh
   npx run verify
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
const found = await collection.find({ _id: insertResult.insertedId });
console.log('Found:', found);
```

## License
Apache 2.0
