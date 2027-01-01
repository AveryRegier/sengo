# Intermediate optimizer refactors

Run after Phase 6 is independently approved. Complete before Phase 7.

Each objective is standalone: load only its file, validate it, commit it, and
stop for review before starting another objective. No objective adds optimizer
behavior.

- [Split plan selection from execution](./01-split-plan-selection.md)
- [Share planner policy](./02-share-planner-policy.md)
- [Use immutable plan context](./03-immutable-plan-context.md)
- [Centralize estimates](./04-centralize-estimates.md)
- [Extract logical execution](./05-extract-logical-execution.md)
- [Reduce test duplication](./06-reduce-test-duplication.md)

## Shared guardrails

- preserve behavior, explain shape, candidate correctness, and S3 requests;
- do not change index metadata or serialization;
- do not add optimizer capability;
- preserve S3 and memory parity;
- make one responsibility move per focused commit;
- stop for independent review after every objective.

Before each objective:

```bash
npm run test:optimizer:report
npm test
```

Record the final `S3_TOTAL` line and every scenario line changed by the
objective's relevant tests. The report run must finish before edits begin.

After each objective:

```bash
npm run test:optimizer
npm run test:optimizer:report
npm test
npm run typecheck
npm run verify
```

Run commands sequentially, in that order. Stop on any failure. Compare the
final report with the saved baseline: request totals and affected scenario
metrics must not regress. If an intentional metric change is required, stop
for user approval instead of weakening a ceiling.

Exit only after all six objectives are independently reviewed.

Return to [phase index](../PHASES.md).
