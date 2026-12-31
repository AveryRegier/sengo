# Phase 1: index build statistics

Goal: expose build-time statistics without changing planner behavior.

Do not begin before Phase 0 passes.

## Deliver

- collect index statistics during existing index build;
- persist optional `stats` in index description;
- load legacy metadata with `stats: undefined`;
- expose stats in explain;
- provide one shell command that refreshes build-time stats for every index on
  a collection.

## Model

```ts
type IndexBuildStats = {
  version: 1;
  collectionDocumentCount: number;
  indexedDocumentCount: number;
  membershipCount: number;
  entryCount: number;
  totalEntryBytes: number;
};
```

Meaning:

- `collectionDocumentCount`: documents read by existing index build scan;
- `indexedDocumentCount`: distinct IDs represented in at least one entry;
- `membershipCount`: sum of ID memberships across all entries;
- `entryCount`: persisted entry files;
- `totalEntryBytes`: sum of exact UTF-8 bytes in serialized entry bodies.

Persist `stats` beside existing index name, keys, and metadata. The field is
optional because existing index descriptions do not contain it.

## Design rules

- reuse current build scan and entry writes;
- do not repeat S3 work;
- count exact bytes written as the S3 entry body, not JSON character length or
  compressed size;
- collect stats from build inputs/output already in memory;
- treat stats as stale build-time metadata;
- never use stats for candidate correctness or selection in this phase;
- do not update stats globally on document writes in this phase;
- stale or absent stats must not alter a candidate set or replace an index plan
  with a scan;
- do not add list, HEAD, or document GET requests to normal index query or
  create paths;
- shell refresh may scan the collection and rebuild indexes because it is an
  explicit maintenance operation;
- prefer an existing collection/index maintenance API when one exists;
- do not invent a MongoDB collection method without checking shell command and
  API conventions first.

Explain serializes build statistics as observed metadata only. It must not
claim estimated or selected-plan behavior yet.

## Relevant files

- S3 metadata and entry persistence:
  `client/src/repository/s3/s3CollectionIndex.ts`;
- shared index build: `client/src/repository/collectionIndex.ts`;
- explain serialization: `client/src/client/explain.ts`;
- executable cost contract:
  `client/tests/client/search/query-optimizer-plan.test.ts`.
- shell dispatch, help, and tests under `shell/src/` and `shell/tests/`.

## Checks

- metadata remains backward compatible;
- legacy index loads without stats;
- values match fixture index files;
- byte totals match independently recomputed serialized entry-body bytes;
- optimizer request report unchanged;
- full filter, ordering, skip, and explain semantics unchanged;
- shell command refreshes every existing index, reports useful per-index
  outcome, and is covered by shell tests.

Exit: actual statistics verified; planner output and S3 query cost unchanged.

Before starting, run:

```bash
npm run test:optimizer:report
npm test
```

Before completion, run:

```bash
npm run test:optimizer
npm test
npm run typecheck
```

Return to [phase index](../PHASES.md).

