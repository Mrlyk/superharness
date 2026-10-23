---
name: implement
description: Implement a piece of work based on a spec or set of tickets.
argument-hint: "[spec-or-ticket]"
disable-model-invocation: true
activation:
  policy: explicit-only
  reason_codes:
    - implement-requested
side_effects:
  - source-code-write
  - git-commit-write
task:
  materialize: optional
requires:
  - test-driven-development
  - implementation-review
---

# Implement

Implement the work described by the user in the spec or tickets.

When the work spans repositories or depends on an external contract, use cross-repository knowledge. Inspect existing domain maps and related checkouts directly to confirm ownership, shared contracts, and verification. Write only to repositories approved by the plan.


Use TDD where possible, at pre-agreed seams. Call the Skill tool with "superharness:test-driven-development".

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Once done, review the work. Call the Skill tool with "superharness:implementation-review". Address every accepted finding.

Commit your work to the current branch.
