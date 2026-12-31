# Phase 1: index build statistics

Goal: expose build-time statistics without changing planner behavior.

Deliver:

- collect index statistics during existing index build;
- persist optional `stats` in index description;
- load legacy metadata with `stats: undefined`;
- expose stats in explain.

Statistics:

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

Rules:

- reuse current build scan and entry writes;
- do not repeat S3 work;
- define exact UTF-8 body byte counting;
- treat stats as stale build-time metadata;
- never use stats for candidate correctness or selection yet.

Checks:

- metadata remains backward compatible;
- legacy index loads without stats;
- values match fixture index files;
- optimizer request report unchanged;
- full filter, ordering, skip, and explain semantics unchanged.

Exit: actual statistics verified; planner output and S3 query cost unchanged.

Return to [phase index](../PHASES.md).

