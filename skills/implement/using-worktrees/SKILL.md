---
name: using-worktrees
description: Create isolated Git worktrees before parallel tasks write when
  their changes are confirmed to conflict in one checkout.
activation:
  policy: agent-auto
  reason_codes:
    - parallel-conflict
side_effects:
  - git-worktree-write
task:
  materialize: required
requires: []
---

# Using Worktrees

Create or reuse isolated Git worktrees only when the current project contains parallel tasks with confirmed conflicting changes. Worktree use materializes Task-backed evidence but creates no workflow phase or profile.

## Eligibility

Use before the first parallel write when planned changes are certain to conflict in one checkout. Serial work, independent write scopes, standalone isolation, and possible conflicts stay in the current checkout. Preserve dirty recovery checkouts; cleanup requires clear ownership and a clean checkout.

## Process

1. Resolve the existing schema v3 task and its repository map, or create one with `superharness task create {task-id} --title "{title}" --json`. The command creates its evidence directories when absent. Record the confirmed parallel conflicts and repository ownership before creating worktrees.
2. Run `superharness task worktree create {task-id} --json` and use the returned paths exactly.
3. Inspect Git status, diff, branch, and recent commits in every returned checkout. Preserve pre-existing edits.
4. Run the returned baseline verification commands before dispatching writers.
5. Give each parallel task explicit ownership and record the integration order or conflict-resolution owner for overlapping paths.
6. Cleanup only through `superharness task worktree prune {task-id} --json`; it removes only a clean checkout on the task branch and preserves everything else.
