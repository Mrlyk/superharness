---
name: test-driven-development
description: Drive observable behavior changes through public-seam RED → GREEN
  testing. Use when the user asks to implement, add, change, adjust, optimize,
  or fix a feature regardless of whether tests are mentioned; asks for
  test-first development, red-green-refactor, or integration tests; or proposes
  a risky or regression-sensitive change with an independently observable
  expected result.
activation:
  policy: agent-auto
  reason_codes:
    - regression-risk
    - high-risk-change
    - tdd-requested
side_effects:
  - source-code-write
task:
  materialize: none
requires: []
---

# Test-Driven Development

Use E2E to verify application behavior. Reserve unit tests for necessary module contracts, with RED before the corresponding implementation.

Tests protect observable behavior while the implementation changes. TDD seeks less code and less knowledge to maintain; review checks that the reduction preserves behavior, clear ownership, and readable rules.

## Default and stopping rule

**Default: add zero unit tests.** Reuse or extend E2E through the application's real UI, HTTP, or CLI entry point. Documentation, formatting, mechanical changes, and type-guaranteed shapes need only their applicable checks. A broken or unavailable E2E environment does not by itself justify substitute unit tests; report the verification gap.

When a unit test qualifies below, start with one test for the changed module contract. Add another only for a distinct caller-visible risk that existing verification cannot catch. Stop when that contract is protected. Do not add tests per function, branch, file, coverage target, or imagined edge case, or hide a large suite inside loops to claim fewer tests.

## Unit test admission

Before creating or expanding a unit test, identify the **module entry point, its real external caller, independent contract, and gap left by E2E or existing tests**. If any is missing, use other verification. A package API, module facade, or published protocol can qualify; the `public` or `export` keyword alone cannot.

Exercise the entry point with its real internal collaborators. Helpers, DTO accessors, internal services, and per-layer methods do not qualify merely because another file calls them. Never expose internals just to test them. Do not assert source/SQL/XML text, private state through reflection, annotations, or internal call counts/order. A name such as `ContractTest` does not establish a module contract. See [tests.md](tests.md).

## Implementation order

**Never write a unit test after implementing its corresponding behavior change.** For work that arrives already implemented, run existing tests, E2E/integration checks, or direct verification. Do not backfill unit tests for reassurance or coverage, or rewind correct code to manufacture RED. A newly discovered defect is a new change: establish its cause and, if the admission rule allows a unit test, reproduce it before fixing it.

For an admitted unit test, run it and observe failure caused by the missing contract, then make the minimal implementation pass. Refactor only after GREEN. An import error, missing dependency, or mocked failure is not behavioral RED. Preserve user edits and existing useful tests; maintaining an existing test for an explicitly changed contract is allowed.

## Smallest clear implementation

For behavior not yet implemented, use a runnable E2E (or admitted contract test) to take one caller-visible requirement through RED, a clear implementation, then GREEN. Preserve the exceptions above for already-implemented work and unavailable E2E. Existing behavior is a constraint; existing internal structure can change.

Before adding a layer, flag, or shared helper, identify the current caller or invariant it serves and what complexity it removes. Start with the operation that already owns the rule; a new coordinator should leave that rule with its owner and avoid a second write path. Similar-looking code with different policy owners does not justify a shared abstraction. Do not add future extension points or expose internals to tests.

When a change crosses domain, persistence, effect, or lifecycle boundaries, or replaces a module, read [simplification.md](simplification.md). Use only the relevant lenses to find coupled concerns, caller obligations, and obstacles to replacing the implementation. A local edit needs no architecture exercise.

After GREEN, remove redundancy made unnecessary on the changed path. Check the whole path: a shorter function that moves policy or ordering obligations onto callers has not reduced that burden. Keep direct control flow, necessary validation, failure distinctions, and useful tests; stop at the task's scope or when further deletion obscures an invariant.

Re-run applicable behavior checks after simplification. Briefly state the removed code, concepts, or caller obligations and any necessary complexity retained, citing the affected path. If no simplification is justified, say so. When review is requested or warranted, use `implementation-review`; do not weaken behavior checks to meet a size target.

## Independent evidence

<CRITICAL_REQUIREMENT>
Tautological tests considered harmful.

Expected results MUST come from caller-visible requirements or an independent specification. Duplicating production logic or confirming self-authored fixtures or mocks is invalid.
</CRITICAL_REQUIREMENT>

Mock only system boundaries; see [mocking.md](mocking.md). Run the task's applicable verification against the final revision. State what actually ran and any unverified behavior.

## Verification checklist

- [ ] E2E or existing checks cover the change; any added unit test fills a stated gap.
- [ ] Each unit test uses a real module entry point and caller, with no internal assertions.
- [ ] Expected results are independent of the implementation.
- [ ] Each new unit test failed for the missing contract before its implementation changed.
- [ ] Real internal collaborators run; substitutes isolate only system boundaries.
- [ ] No redundant or post-implementation unit tests were added.
- [ ] The implementation adds only what current behavior needs; simplification preserves readable rules, boundaries, and useful tests.
- [ ] Applicable checks passed on the final revision; remaining gaps are explicit.
