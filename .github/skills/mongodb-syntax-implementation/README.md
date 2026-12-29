# MongoDB Syntax Implementation Skill

This skill guides developers through implementing new MongoDB-compatible features in Sengo. It combines best practices from the project with a comprehensive workflow that ensures clean, performant, well-tested implementations.

## Files in This Skill

- **SKILL.md** — Main skill file. This is what the agent loads when you invoke `/mongodb-syntax-implementation`
- **README.md** — This file. Overview and reference.

## Related Documentation

- **.github/instructions/sengo-explain-mode.instructions.md** — Sengo-specific explain requirements
- **docs/INDEX-DESIGN.md** — Sengo-specific index design

## Quick Start

### If You're Implementing a New MongoDB Operator

1. Invoke the skill: `/mongodb-syntax-implementation: I want to add $between operator for numeric range queries`
2. The skill accepts a tests-only handoff and guides 6 implementation phases:
   - **Test Contract**: Run and inspect only the Vitest tests from `/mongodb-test`
   - **Design Phase**: Plan OO structure from the delivered contract
   - **Implement**: OO design avoiding parameter bloat
   - **Explain Mode**: Integrate with cost/plan reporting
   - **Documentation**: Update SUPPORTED-COMMANDS-OPERATORS.md
   - **Validation**: Shell testing, performance checks

### Typical Workflow

```
1. Agent runs `/mongodb-test` to read the specification and validate behavior with `mongosh`
2. `/mongodb-test` delivers Vitest tests only
3. Agent loads `/mongodb-syntax-implementation`, which may inspect only that test contract
4. Agent ensures explain mode works and indexes are optimized
5. Agent updates documentation and validates in shell
```

## Key Principles Embedded in This Skill

1. **Test Contract First** — Delivered `/mongodb-test` Vitest tests are the sole MongoDB behavior source
2. **Test-Driven** — Tests written before implementation; tests define the contract
3. **Strict Role Separation** — Implementation never reads MongoDB specifications or runs MongoDB black-box probes
4. **Performance Through Design** — Index optimization is mandatory, not optional
5. **Clean OO Code** — Operators as objects/strategies, not switch statements
6. **Explain Mode Integration** — Cost/plan visibility required from day one
7. **Clean Room** — No MongoDB source copying; original implementations only

## Files Modified When Using This Skill

A typical feature implementation touches:

```
client/src/client/search/expr/<feature>.ts          # New operator logic
client/src/client/search/expr/index.ts              # Register operator
docs/SUPPORTED-COMMANDS-OPERATORS.md         # Update support matrix
.github/skills/sengo/SKILL.md                # Example code in /sengo skill
```

Optional backend-specific files:
```
client/src/repository/s3/<feature>.ts        # S3-specific optimization (if needed)
client/src/repository/memory/<feature>.ts    # Memory-specific impl (if needed)
```

## Example: Implementing $between

Request:
```
/mongodb-syntax-implementation: I need to add $between operator 
for range queries like { age: { $between: [18, 65] } }
```

Skill workflow:
1. `/mongodb-test` reads the public specification and validates it with local `mongosh`
2. `/mongodb-test` delivers positive, boundary, empty, type, invalid, and integration Vitest tests
3. **Phase 1**: Accept the tests-only handoff and run the targeted baseline
4. **Phase 2**: Plan `BetweenOperatorHandler` from the tests alone
5. **Phase 3**: Implement `between.ts` and register it in `index.ts`
6. **Phase 4**: Add explain instrumentation → report `appliedAt: 'postLoad'`
7. **Phase 5**: Update SUPPORTED-COMMANDS-OPERATORS.md
8. **Phase 6**: Test in /sengo-shell → verify interactive behavior

## Integration with Other Skills

This skill works alongside:

- **`/sengo` skill** — Generate code using newly implemented features
- **`/mongodb-test` skill** — Own specification reading and `mongosh` validation, then deliver Vitest tests
- **`/sengo-shell` skill** — Test features interactively in Sengo shell
- **`/sengo-explain-optimizer` skill** — Diagnose explain mode output
- **`/caveman` skill** — Keep implementation chat tokens low
- **`/rubber-duck` skill** — Review OO design before implementation
- **`/code-review` skill** — Review final implementation for correctness

## Tests and Validation

The implementation skill emphasizes:

- **S3BucketSimulator Testing** — End-to-end tests with S3 mock backend
- **Performance Validation** — `s3sim.getLogs()` proves index optimization works
- **MongoDB Compatibility** — Implementation behavior is defined solely by delivered Vitest tests
- **Integration Testing** — Features work with sort, limit, compound indexes, explain mode

All tests use **Vitest** (not Jest), no new dependencies added.

## Design Patterns Introduced

The skill teaches:

- **Operator Registry Pattern** — Handlers registered in a map, not inline logic
- **Strategy Pattern** — Query steps as interchangeable objects
- **Command Pattern** — Complex operations as command objects
- **Options Objects** — Avoid method parameter bloat
- **Null Object Pattern** — Optional features with no-op implementations

## Performance Requirements

Every implementation must:

1. **Smart Index Design** — Index keys minimize S3 document fetches
2. **Compound Index Support** — Work efficiently with multi-field indexes
3. **Sort/Limit Optimization** — Leverage index sort order
4. **No Unnecessary Scans** — Document any full-collection scans in explain output

## Documentation Links in the Skill

The skill references:

- [Sengo Explain Mode Guide](../instructions/sengo-explain-mode.instructions.md) — How to instrument explain
- [Index Design Principles](../../docs/INDEX-DESIGN.md) — How S3/Memory indexes work
- [Unsupported Operators Guard](../instructions/sengo-unsupported-mongo-operators.instructions.md) — What not to implement

## Validation Checklist

The skill includes a final checklist:

- ✅ `/mongodb-test` handoff contains Vitest tests only
- ✅ No MongoDB specification or `mongosh` artifact was inspected by implementation
- ✅ All delivered tests pass with S3BucketSimulator
- ✅ OO design: no switch/if chains
- ✅ Index optimization verified via `s3sim.getLogs()`
- ✅ Explain mode reports feature correctly
- ✅ /sengo-shell tests pass
- ✅ Documentation updated
- ✅ /sengo skill updated
- ✅ Both S3 and Memory backends supported
- ✅ No build/test infrastructure changes
- ✅ Code clean (minimal comments, clear naming)

## Invoking the Skill

```bash
# From VS Code Copilot Chat:
/mongodb-syntax-implementation: What MongoDB operator do you want to add?

# Or for a specific feature:
/mongodb-syntax-implementation: Implement $startsWith operator for text pattern matching
```

The agent loads SKILL.md and guides you interactively through each phase.

---

**Next Steps:**
- Use this skill when you have a MongoDB feature to implement
- Request `/mongodb-test` if the tests-only handoff is missing or incomplete
- Test your implementation in `/sengo-shell` to validate end-to-end behavior
