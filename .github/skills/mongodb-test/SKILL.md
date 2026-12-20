---
name: mongodb-test
description: Own MongoDB specification reading and isolated mongosh black-box validation, then deliver original Vitest tests as the sole compatibility contract for /mongodb-syntax-implementation.
argument-hint: What MongoDB operator or feature do you want to implement, and what is your target API signature?
---

# MongoDB Compatibility Test Guide

Use this skill when implementing tests for a new MongoDB-compatible feature in Sengo, such as:
- New query operators (e.g., `$between`, `$regex`)
- New update operators (e.g., `$inc`, `$push`)
- New command options (e.g., `projection`, `collation`)
- New commands (e.g., `bulkWrite`)

## When to Use This Skill

✅ **Use this skill when:**
- Defining the behavioral contract for a MongoDB feature not yet in Sengo
- Reading MongoDB specifications and resolving ambiguities with isolated black-box tests
- Delivering original Vitest tests for `/mongodb-syntax-implementation`

❌ **Don't use this skill for:**
- Fixing bugs in existing features (use direct debugging)
- Reviewing or refactoring existing code (use code-review or rubber-duck skills)
- Documenting existing features (update docs directly)
- Implementing the feature itself

## Specification/Test-Only Boundary

This skill owns the complete MongoDB specification and black-box-testing role.
It may read public MongoDB specifications and run isolated local `mongosh`
probes. It must never inspect MongoDB source code or implementation internals.

After this skill finishes, its deliverable to `/mongodb-syntax-implementation`
must be Vitest tests only. Do not hand over:

- MongoDB documentation, specification excerpts, URLs, or summaries
- Behavior matrices or black-box observation logs
- Temporary `mongosh` scripts or raw command output
- MongoDB or `mongosh` version evidence
- Proposed implementation structures or source-level hints

The Vitest tests must independently encode the public behavior contract through
original fixtures, assertions, and expected errors. If behavior cannot be made
clear in a test, add or revise a test before handoff; do not send prose behavior
notes to the implementation role.

When a separate agent or session is available, perform implementation in a fresh
one so it has no specification or black-box context. Otherwise, the implementation
turn must explicitly limit itself to the delivered test files and must not use
prior conversation content or tool output from this role.

## Workflow Phases

### Phase 1: Design from MongoDB Documentation

1. **Read the public MongoDB specification** for the exact feature
2. **Note**: parameter names, return types, error conditions, edge cases
3. Build a behavior matrix covering success, no-match, empty, boundary, type,
   invalid-input, error, and integration cases. Mark undocumented assumptions and
   ambiguities explicitly.

### Phase 2: Validate the Behavior Matrix with Local `mongosh`

Before writing Vitest expectations, prove the expected behavior against a local
MongoDB server.

1. Confirm `mongosh` and `mongod` are installed and record both versions.
2. Start `mongod` with a dedicated temporary `dbpath` and unused port. Never use an
   existing user database or production deployment.
3. Create a temporary script outside the repository with a dedicated database and
   original fixtures. Recreate every documented or inferred behavior from the
   behavior matrix.
4. Assert actual values and ordering; do not rely only on visual inspection. For
   expected errors, catch the exception and assert the observed code and meaningful
   error category.
5. Print expected and actual values for every case. Probe ambiguities, especially
   scalar-versus-array matching, nested values, empty operands, missing fields,
   `null`, type mismatches, duplicate values, option interactions, and invalid forms.
6. Run with `mongosh --quiet --host 127.0.0.1 --port <port> <script>`.
   Stop the isolated server after the script completes.
7. Treat the captured output as the compatibility oracle for Vitest expectations.
   Document MongoDB-version differences or unsupported syntax instead of guessing.
8. Keep MongoDB behavior validation separate from Sengo-only S3 operation counts,
   candidate-loading metrics, and explain output.

```javascript
function same(actual, expected) {
  const actualJson = EJSON.stringify(actual);
  const expectedJson = EJSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`Expected ${expectedJson}, received ${actualJson}`);
  }
}

const actual = database.items.find({ values: { $newOp: operand } }).toArray();
same(actual.map(item => item._id).sort(), ['i1', 'i2']);
```

If `mongosh` cannot be run locally, stop before declaring the expected behavior
proven. Report the missing prerequisite and ask the user how to provide local
MongoDB rather than substituting assumptions for observed behavior.

### Phase 3: Write Original Test Examples

Rewrite MongoDB documentation examples with **different domain nouns** but **identical syntax**:

**MongoDB Docs:**
```javascript
// Find posts where category is "technology" or "sports"
db.posts.find({ $or: [ { category: "technology" }, { category: "sports" } ] })
```

**Your Test:**
```typescript
// Find recipes where cuisine is "Italian" or "Mediterranean"
collection.find({ $or: [ { cuisine: "Italian" }, { cuisine: "Mediterranean" } ] })
```

Rules:
- Same syntax structure, different domain (posts → recipes, category → cuisine)
- Maintain logical relationships (comparisons stay numeric/string-appropriate)
- Write 3–4 test scenarios: basic positive, edge case (empty results), integration (with index/sort/limit)

### Phase 4: Build End-to-End Tests with S3BucketSimulator

Use Vitest with Arrange-Act-Assert pattern:

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { SengoClient } from '../../src/client/client';
import { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

describe('New Feature', () => {
  let s3sim: S3BucketSimulator;
  let collection: SengoCollection<TestDoc>;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    // Setup collection with S3 simulator
    // Insert test data
    // Create indexes
    s3sim.clearLogs(); // Track only the operation under test
  });

  it('basic positive case', async () => {
    const result = await collection.find({ field: { $newOp: value } }).toArray();
    expect(result.length).toBe(expected);
    
    // Verify efficient S3 usage
    const logs = s3sim.getLogs();
    const documentFetches = logs.filter(log => 
      log.command === 'getObject' && log.key.includes('/data/')
    );
    expect(documentFetches.length).toBe(expectedDocumentsLoaded);
  });

  it('edge case: empty result', async () => {
    const result = await collection.find({ field: { $newOp: impossible } }).toArray();
    expect(result.length).toBe(0);
  });

  it('integrates with index, sort, limit', async () => {
    await collection.createIndex({ field: 1 });
    const result = await collection
      .find({ field: { $newOp: value } })
      .sort({ otherField: 1 })
      .limit(1)
      .toArray();
    
    expect(result.length).toBe(1);
    // Verify minimal document loads via s3sim.getLogs()
  });
});
```

**Key Testing Principles:**
- Track S3 operations to verify index optimization reduces document fetches
- Test integration with sort, limit, and compound indexes
- Validate MongoDB compatibility (use rewritten examples)
- Test edge cases (empty, single, boundary conditions)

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

### Phase 5: Deliver the Tests-Only Handoff

1. List every delivered Vitest test file by path.
2. Confirm the targeted tests fail for the missing feature and pass for any
   already-supported prerequisite behavior.
3. Deliver the test files and paths only. Keep the specification, behavior
   matrix, temporary scripts, versions, and raw `mongosh` output in the
   specification role; do not include them in the handoff.
4. Do not implement source changes, suggest algorithms, name internal classes,
   or advise how Sengo should satisfy the tests.
5. If the implementation role reports that a test is incomplete or ambiguous,
   revise the Vitest tests here. Never explain the missing behavior through prose
   or provide the raw black-box result.
6. Do not perform implementation after handoff. End this role with the identified
   test paths; a separate implementation invocation must continue.

## Non-Negotiable Rules

1. **MongoDB Compatibility First**: Tests provided by clients take highest priority over alternative approaches
2. **Black-Box Only**: Never inspect MongoDB source or implementation internals; use public behavior and local `mongosh`
3. **Test-Driven**: Write tests before implementation
4. **No Infrastructure Changes**: Don't touch build, test runners, linters, or CI/CD
5. **Tests-Only Handoff**: `/mongodb-syntax-implementation` receives Vitest tests, never specifications or black-box artifacts

## CRITICAL Process Rules

**BEFORE writing or handing off tests:**
- ✅ Run `npm test` and **document baseline test counts** (Test Files passed/failed, Tests passed/failed)
- ✅ Verify what test files already exist (provided by user vs pre-existing)
- ✅ Identify the requested phase(s) and avoid implementing later phases unless asked
- ✅ Prove each intended behavior with assertions in local `mongosh`

**DO NOT:**
- ❌ Push to git (let user decide when to push)
- ❌ Call task_complete until full test suite passes baseline comparison
- ❌ Mark "complete" if there are unexpected test failures in adjacent features
- ❌ Commit if test results are unknown

## Validation Checklist

Before considering the feature complete:

- [ ] **Baseline verified**: Compared `npm test` results before and after
- [ ] **No regressions**: All previously passing tests still pass
- [ ] **Future phases only**: Only Phase N+1/N+2 failures are expected
- [ ] Behavior matrix was asserted with local `mongosh`; expected and actual output were recorded
- [ ] MongoDB and `mongosh` versions were recorded
- [ ] MongoDB examples rewritten with original domain
- [ ] No build/test infrastructure changes
- [ ] Code clean (minimal comments, clear naming)
- [ ] Handoff contains only Vitest tests and identifies them by path
- [ ] No specification, behavior matrix, `mongosh` script, raw output, or implementation hint is included in the handoff

## Related References

- [.github/skills/sengo/references/SUPPORTED-COMMANDS-OPERATORS.md](../sengo/references/SUPPORTED-COMMANDS-OPERATORS.md) — Current support matrix

## Quick Checklist: Build the Test Handoff

1. ✅ Read MongoDB docs for the feature
2. ✅ Build a behavior matrix
3. ✅ Reproduce and assert the matrix with local `mongosh`
4. ✅ Write rewritten test examples
5. ✅ Build tests with S3BucketSimulator
6. ✅ Hand off only identified Vitest test files

Use `/caveman` skill to keep output tokens low during implementation.
