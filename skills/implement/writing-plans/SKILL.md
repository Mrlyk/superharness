---
name: writing-plans
description: Preserve proportional task evidence when a clarification,
  acceptance boundary, confirmed decision, review, handoff, recovery need, or
  implementation complexity must survive the current conversation.
activation:
  policy: agent-auto
  reason_codes:
    - durable-clarification
    - evidence-requested
    - multi-slice
    - review-needed
    - handoff-needed
side_effects:
  - filesystem-write
  - git-commit-write
task:
  materialize: optional
requires: []
---

# Task Evidence

Leave enough evidence for a later reader to understand the change without the current conversation. Evidence grows by need: Taskless, Task-backed Brief, or Planned Task-backed.

An explicit PRD, technical plan, implementation plan, or durable task-record request activates this skill. Resolve open product or architecture decisions with the user first; `batch-grill-me` can assist when installed.

## Evidence ladder

### Taskless

Use Taskless when all three conditions hold:

- The change is small and mechanical.
- No clarification or decision needs to survive.
- Review, handoff, isolation, and cross-session recovery need no durable context.

Create no task document.

### Task-backed Brief

Materialize a Brief when a later reader must distinguish a settled conversation fact from an omission. It records the task definition plus one risk, impact, and verification table.

### Planned Task-backed

Extend the same Brief when implementation crosses behavior slices, modules, interfaces, repositories, worktree boundaries, or non-obvious verification. Add only a compact technical plan.

## Materialize evidence

Start from the settled request, relevant specs and learnings, current Git state, code, and existing task evidence. Choose the shallowest evidence tier that preserves every fact affecting scope, acceptance, or later review.

For a new Task-backed task, derive `{MM}-{DD}-{short-kebab-purpose}`, append the lowest unused numeric suffix on collision, and run `superharness task create {task-id} --title "{title}" --json`. This creates the evidence directories on demand without project initialization. Reuse only an exact task id supplied by the user or already established in the conversation.

Read [references/evidence-contract.md](references/evidence-contract.md) in full whenever evidence is Task-backed. Write `.superharness/tasks/{task-id}/plan.md`, set `task.json.artifacts.plan` to `plan.md`, and preserve every other task field. A later reviewer should find every durable clarification, deliberate non-goal, observable gate, and no detail better read from current code.

## Cross-repository evidence

For work that spans repositories or depends on an external contract:

- Inspect existing domain maps and related checkouts directly, confirming Git origins and repository ownership before planning writes.
- Carry the map's relevant impact routing and contracts into the evidence, and classify every affected repository as writable or read-only.

For Task-backed cross-repository evidence, run `superharness task repos add {task-id} <git-url>` for every user-authorized writable non-primary repository. Leave read-only repositories unregistered, record exact files and per-repository verification in the plan, and finish when `task.json.repositories` identifies every writable repository.

## Commit evidence

For Task-backed evidence, after the final re-read and every applicable validation succeeds, run `superharness task commit {task-id} --json`. This command commits only regular-file `plan.md` and `task.json` artifacts with exact pathspecs. Evidence is durable when the command succeeds; `created: false` means the same artifacts were already committed unchanged.
