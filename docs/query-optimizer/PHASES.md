# Delivery phases

Load only current phase file. Each phase file is self-contained: it contains the
design invariants, source map, checks, and boundaries needed for that phase.
Read [DESIGN.md](./DESIGN.md) only when changing optimizer-wide policy.

- Phase 0 complete: [baseline](./phases/00-baseline.md)
- Phase 1 complete: [index statistics](./phases/01-index-statistics.md)
- Phase 2 complete: [index effects](./phases/02-index-effects.md)
- Phase 3 complete: [AND plans](./phases/03-and-plans.md)
- Phase 4 complete: [OR plans](./phases/04-or-plans.md)
- Next: [05 order, limit, skip](./phases/05-order-limit-skip.md)
- Future: [06 selection](./phases/06-plan-selection.md)
- Final: [07 consolidation](./phases/07-consolidation.md)

## Phase protocol

Implement one phase only. Do not prepare future execution paths.

Before phase:

```bash
npm run test:optimizer:report
npm test
```

Before completion:

```bash
npm run test:optimizer
npm test
npm run typecheck
```

Stop phase if:

- document GETs increase without documented reason;
- candidate set loses a true match;
- scan replaces viable index plan;
- skip moves before exact verification;
- cancellation leaves active S3 work;
- request ceilings increase without documented cause;
- S3 report loses an operation category.

After phase, update only phase status and next-phase link. Then commit if
requested.

