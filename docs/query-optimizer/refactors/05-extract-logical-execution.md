# Refactor 5: extract logical execution

Goal: remove logical execution machinery from the collection store.

## Deliver

Extract independently testable units for:

- ordered merge;
- logical candidate iteration;
- intersection;
- union/deduplication;
- demand limiting;
- cancellation propagation.

## Guardrails

- no eager loading regression;
- preserve candidate iteration and `next()` release behavior;
- no extra document GET, index read, or list;
- storage access remains injected or adapter-based.

## Checks

- `s3CollectionStore.ts` primarily coordinates plan selection and adapters;
- direct unit tests cover moved execution units;
- all early-close, limit, skip, and residual tests pass;
- S3 report remains unchanged.

Stop for independent review. Do not start Refactor 6 in same change.
