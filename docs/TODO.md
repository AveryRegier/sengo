# TODO



## Cleanup
- [ ] Tighten optimizer test types by replacing remaining `any` assertions and
      simulator/store casts with shared typed test helpers.
- [ ] Review direct `S3BucketSimulator.getLogs()` classification remaining in
      optimizer tests for reuse through the shared access-log helpers.

## Index Maintenance Gaps / Future Work
- [x] Ensure index maintenance is handled for document deletion (deleteOne/remove)
- [ ] Extend index maintenance for full document replacement (not just $set)
- [ ] Add index maintenance for bulk operations (bulk insert/update/delete)
- [ ] Consider transactional consistency: handle partial failures between index and document persistence
