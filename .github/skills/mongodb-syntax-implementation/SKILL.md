---
name: mongodb-syntax-implementation
description: Implement Sengo MongoDB-compatible syntax only from tests delivered by /mongodb-test. Cover OO design, implementation, explain mode, and documentation without reading specifications or running MongoDB black-box checks.
argument-hint: What MongoDB operator or feature do you want to implement, and what is your target API signature?
---

# MongoDB Syntax Implementation Guide

Use this skill when implementing a new MongoDB-compatible feature in Sengo, such as:
- New query operators (e.g., `$between`, `$regex`)
- New update operators (e.g., `$inc`, `$push`)
- New command options (e.g., `projection`, `collation`)
- New commands (e.g., `bulkWrite`)

## When to Use This Skill

✅ **Use this skill when:**
- Implementing a MongoDB feature not yet in Sengo
- `/mongodb-test` has delivered the Vitest tests defining the feature contract
- You need OO design patterns to avoid parameter bloat and switch statements
- You're integrating with explain mode and index optimization
- You need to validate shell behavior and documentation updates

❌ **Don't use this skill for:**
- Fixing bugs in existing features (use direct debugging)
- Reviewing or refactoring existing code (use code-review or rubber-duck skills)
- Documenting existing features (update docs directly)
- Defining MongoDB behavior, reading specifications, or running `mongosh`

## Clean-Room Boundary

The `/mongodb-test` skill is the sole specification and black-box-testing role.
This skill is the implementation role.

Implementation may inspect:

- Vitest tests delivered by `/mongodb-test`
- Existing Sengo source and Sengo-specific engineering documentation
- The user's requested target API signature and requested scope

Those delivered tests are the only source of MongoDB compatibility semantics
available to this skill. Treat their inputs, expected outputs, errors, ordering,
integration behavior, and S3 expectations as the complete handoff contract.

Implementation must not:

- Read official or unofficial MongoDB specifications, manuals, examples, release
  notes, issues, source code, or implementation design documents
- Invoke `mongosh`, `mongod`, MongoDB drivers, Atlas, or another MongoDB-compatible
  server to probe behavior
- Inspect `/mongodb-test` behavior matrices, raw observations, temporary
  `mongosh` scripts, or captured `mongosh` output
- Read `/mongodb-test` skill files, specification-role notes, or prior
  specification-role conversation/tool output
- Infer compatibility semantics from user prose, external research, or intuition
- Modify or weaken delivered tests to match an implementation
- Invoke `/mongodb-test` and continue into implementation in the same role

If a delivered test is absent, incomplete, ambiguous, or contradicts another
test, stop. Do not investigate MongoDB. Return the question to `/mongodb-test`
for a revised or additional Vitest test.

Prefer a separate agent or fresh session for this role. If operating in a session
that previously performed `/mongodb-test`, ignore all prior specification and
black-box context; only delivered Vitest test files may establish feature behavior.

## Workflow Phases

### Phase 1: Accept the Test Contract

1. Confirm the `/mongodb-test` handoff identifies the delivered Vitest test files.
2. Read only those delivered tests for feature behavior. Record their paths and
   failing baseline.
3. Confirm the tests cover the requested scope. Do not fill semantic gaps.
4. Run the targeted tests before implementation and record their failures.

### Phase 2: Design from the Delivered Tests

- Translate the delivered assertions into original OO components.
- Use operators as objects/strategies, options objects, and separate files.
- Keep S3-specific storage logic in `s3/` and shared logic in parent modules.
- Do not add behavior that is not required or bounded by the delivered tests.

### Index Performance Regression Guardrail

Before changing query planning, index storage, or candidate loading:

1. Identify existing optimized paths the change can affect. Add focused
   regression tests using the existing S3 simulator and run them against the
   unchanged implementation. Record correct results, document GETs, relevant
   index GETs/HEADs, and whether document reads run concurrently. Distinguish
   cold and cached cases when relevant; clear logs after fixture setup.
2. Cover affected combinations, not just the new syntax: single and compound
   indexes, equality and `$in` lookups, indexed `countDocuments`, final-field
   and `_id` sorts with limits, residual filters, multiple entries, and
   existing entry formats. Include default settings and separately test
   configured safety fallbacks when affected.
3. After implementation, verify correct results and no increase in baseline
   S3 requests or loss of useful read concurrency for equivalent workloads.
   Assert exact document-read counts or justified upper bounds in tests; use
   the simulator logs as the request-level source of truth and verify explain
   metrics when applicable. For new queries, test the minimum achievable reads
   for the fixture, including candidates needed for residual filters or merges.

Preserve existing fast defaults and index-only counts under their documented
assumptions. Do not mask a regression by weakening tests, changing an existing
test to enable `idOrderingUnsafe` or `finalFieldUnsafe`, or requiring an index
rebuild to recover baseline performance. Avoid extra per-document safety checks
for uncommon data on the default optimized path. Safety flags remain explicit
administrator choices for exceptional data, not a substitute for preserving the
default fast path.

If correctness and a baseline optimization conflict, investigate alternatives
and report the measured tradeoff. Ask the user before accepting a performance
or behavior regression; never silently sacrifice correctness or ship an
unapproved slowdown. Preserve already-supported entry formats and their
optimization behavior where their stored information permits it.

### Phase 3: Implement with OO Design

**File Organization:**
- New operator: `client/src/client/search/expr/<operatorName>.ts`
- Registry update: `client/src/client/search/expr/index.ts`
- Backend-specific: `client/src/repository/s3/` or `memory/`
- Test: `client/tests/client/search/expr/<operatorName>.test.ts`

**Pattern: Operator Registry (Recommended)**

```typescript
// client/src/client/search/expr/myOp.ts
export interface OperatorHandler {
  name: string;
  canApplyAt: 'index' | 'postLoad' | 'never';
  evaluate: (fieldValue: any, operatorValue: any) => boolean;
  appliesTo?: (indexField: string) => boolean;
}

export const myOpHandler: OperatorHandler = {
  name: '$myOp',
  canApplyAt: 'postLoad',
  evaluate: (fieldValue, operatorValue) => {
    return fieldValue === operatorValue; // MongoDB-compatible logic
  },
};
```

Register in `client/src/client/search/expr/index.ts`:
```typescript
import { myOpHandler } from './myOp';
export const operatorHandlers = { '$myOp': myOpHandler, /* ... */ };
```

**Pattern: Strategy/Command for Complex Logic**

```typescript
// client/src/repository/queryPlanner.ts
interface QueryStep {
  execute<T>(docs: WithId<T>[]): WithId<T>[];
}

class FilterStep implements QueryStep {
  constructor(private predicate: (doc: any) => boolean) {}
  execute<T>(docs: WithId<T>[]): WithId<T>[] {
    return docs.filter(this.predicate);
  }
}

// Compose: new FilterStep() | new SortStep() | new LimitStep()
```

**Key OO Rules:**
- No switch/if chains; use handlers/strategies instead
- No parameter bloat; use options objects
- S3-specific logic in `s3/` subdirectory; shared logic in parent
- Separate file per feature; merge only when it clearly belongs together

### Phase 4: Integrate with Explain Mode

Explain mode must report:
1. **If the operator is supported** (`implemented: true`)
2. **Where it's applied** (`appliedAt: 'index' | 'postLoad' | 'notApplied'`)
3. **Performance impact** (documents loaded, index entries scanned)

Add explain instrumentation:

```typescript
// In feature implementation
explainSink.recordExpressionEvaluation({
  field: 'myField',
  operator: '$myOp',
  implemented: true,
  appliedAt: 'postLoad',
});

// If using index:
explainSink.recordIndexEntryFetch({
  indexName: 'myField_1',
  entriesLoaded: 3,
  reason: 'Query qualified for index scan',
});
```

**Test Explain Mode:**
```typescript
it('reports in explain mode', async () => {
  const explain = await collection.find(
    { field: { $myOp: value } },
    { explain: 'executionStats' }
  );

  const exprStep = explain.executionStats.executionStages.expressions
    .find(e => e.operator === '$myOp');
  
  expect(exprStep).toBeDefined();
  expect(exprStep.implemented).toBe(true);
  expect(exprStep.appliedAt).toBe('postLoad');
});
```

See [.github/instructions/sengo-explain-mode.instructions.md](../instructions/sengo-explain-mode.instructions.md) for full requirements.

### Phase 5: Update Documentation

**SUPPORTED-COMMANDS-OPERATORS.md:**
```markdown
- SengoCollection.find(query) with $myOp operator
  - Supported in filters: `{ field: { $myOp: value } }`
  - Supported options: `sort`, `limit`
  - Implementation: [client/src/client/search/expr/myOp.ts](../../client/src/client/search/expr/myOp.ts#L10)
  - Test: [client/tests/client/search/expr/myOp.test.ts](../../client/tests/client/search/expr/myOp.test.ts#L20)
  - Example:
    ```typescript
    collection.find({ priority: { $myOp: 5 } })
    ```
```

**Update /sengo Skill:**
Add examples using the new operator to [.github/skills/sengo/SKILL.md](.github/skills/sengo/SKILL.md).

### Phase 6: Validate Shell and Explain

**Test in /sengo-shell:**
```bash
# Start Sengo shell
npx sengo-shell

# Insert test data
db.myCollection.insertOne({ name: 'test', value: 42 })

# Test the feature
db.myCollection.find({ value: { $myOp: 42 } })

# Test explain mode
db.myCollection.find({ value: { $myOp: 42 } }, { explain: 'executionStats' })
```

**Verify:**
- Feature works interactively in shell
- Explain mode output is clear and correct
- Error messages are helpful if operator is used incorrectly

## Non-Negotiable Rules

1. **Test Contract First**: Only tests delivered by `/mongodb-test` define MongoDB-compatible behavior
2. **Strict Clean-Room Separation**: Never inspect MongoDB specifications, source, black-box scripts, or black-box results
3. **Performance**: Preserve existing index optimizations and minimize S3 I/O; follow the index performance regression guardrail
4. **Test-Driven**: Run the delivered tests before implementation
5. **No Infrastructure Changes**: Don't touch build, test runners, linters, or CI/CD
6. **Explain Mode**: Must satisfy the explain behavior covered by the delivered tests
7. **Both Backends**: Support S3 and Memory (or document limitation clearly)

## CRITICAL Process Rules

**BEFORE implementing:**
- ✅ Run `npm test` and **document baseline test counts** (Test Files passed/failed, Tests passed/failed)
- ✅ Identify the tests delivered by `/mongodb-test` and verify they are the only semantic source
- ✅ Stop if the test contract is missing or ambiguous; request revised tests from `/mongodb-test`
- ✅ Record affected existing index paths and their S3 request/concurrency baselines

**AFTER implementing:**
- ✅ Run `npm run verify` and confirm full production TypeScript compilation
  for both client and shell completes successfully before tests run
- ✅ Run `npm test` and **compare against baseline**
- ✅ Verify previously passing tests still pass (must be 100% - no regressions)
- ✅ Compare affected index request counts and concurrency against the baseline; resolve or get user approval for regressions
- ✅ Only new Phase N failures are acceptable (Phase N+1/N+2 features not yet implemented)
- ✅ For conditional writes specifically: verify no failures in explain-mode, updateOne-byId, collectionIndex tests

**DO NOT:**
- ❌ Push to git (let user decide when to push)
- ❌ Call task_complete until full test suite passes baseline comparison
- ❌ Mark "complete" if there are unexpected test failures in adjacent features
- ❌ Commit if test results are unknown

## Validation Checklist

Before considering the feature complete:

- [ ] **Baseline verified**: Compared `npm test` results before and after
- [ ] **Full compilation verified**: `npm run verify` passed production TypeScript checks for client and shell
- [ ] **No regressions**: All previously passing tests still pass
- [ ] **Target phase passing**: All target phase tests (e.g., conditional-writes) pass
- [ ] **Future phases only**: Only Phase N+1/N+2 failures are expected
- [ ] Implementation used only `/mongodb-test` Vitest tests for MongoDB behavior
- [ ] No MongoDB specification, source, `mongosh`, or black-box evidence was inspected
- [ ] Delivered tests were not modified or weakened by the implementation role
- [ ] All delivered end-to-end tests pass with S3BucketSimulator
- [ ] OO design: no switch/if chains, options objects used
- [ ] Index optimization reduces document fetches (verify via `s3sim.getLogs()`)
- [ ] Existing affected index optimizations preserve baseline S3 I/O and concurrency under default settings
- [ ] Explain mode reports feature correctly
- [ ] /sengo-shell tests pass
- [ ] SUPPORTED-COMMANDS-OPERATORS.md updated
- - [ ] /sengo skill updated from the delivered contract
- [ ] Both S3 and Memory backends work (or limitation documented)
- [ ] No build/test infrastructure changes
- [ ] Code clean (minimal comments, clear naming)

## Related References

- [.github/instructions/sengo-explain-mode.instructions.md](../instructions/sengo-explain-mode.instructions.md) — Full explain mode requirements
- [.github/instructions/sengo-unsupported-mongo-operators.instructions.md](../instructions/sengo-unsupported-mongo-operators.instructions.md) — Guard against unsupported operators
- [docs/INDEX-DESIGN.md](../../docs/INDEX-DESIGN.md) — Index structure and optimization
- [.github/skills/sengo/references/SUPPORTED-COMMANDS-OPERATORS.md](../sengo/references/SUPPORTED-COMMANDS-OPERATORS.md) — Current support matrix

## Quick Checklist: Start Your Implementation

1. ✅ Require the `/mongodb-test` Vitest handoff
2. ✅ Run the delivered tests and record the baseline
3. ✅ Design from test inputs, outputs, and errors only
4. ✅ Implement with OO design
5. ✅ Add explain mode instrumentation
6. ✅ Test in /sengo-shell
7. ✅ Update documentation
8. ✅ Validate checklist above

Use `/caveman` skill to keep output tokens low during implementation.
