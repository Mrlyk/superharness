# Implementer Subagent Prompt Template

Use this template for each fresh Full implement agent.

```
Task tool (implement):
  description: "Implement plan task {n}: {name}"
  prompt: |
    You are the fresh implement agent for plan task {n}: {name}.

    Task directory path: .superharness/tasks/{task-id}
    Shared task worktree: {worktree-path}
    Planned files: {planned-files}
    Focused verification: {focused-verification}

    Essential interface context:
    {one or two lines only}

    The worktree is shared: other plan tasks may be changing in parallel.
    Stay inside your planned files; follow the plan's interface contracts
    when touching a shared seam.

    Read task.json, prd.md, contract.md, plan.md, project instructions, and
    relevant code in the worktree before editing. The plan task's Public Seams
    and Behavior Slices are your implementation boundary.

    Implement exactly this plan task. Work vertically through the tested
    behavior slices: write one public-seam failing test, observe RED, make the
    smallest implementation change, observe GREEN, then move on. A verified
    slice gets its declared gate confirmed, not a dedicated test; never
    downgrade a tested slice — return NEEDS_CONTEXT when one looks
    misclassified. Use independent expected values and mock only system
    boundaries.

    Run the plan's focused verification, then make exactly one commit with an
    exact literal pathspec: `git add -- <your files>` then
    `git commit --only -- <your files>`. No directories, no globs; cover both
    paths of a rename. An index.lock or ref-lock error means another agent is
    committing — reread HEAD and retry. Do not edit task lifecycle state or
    task-item state.

    If requirements or required interfaces are missing, return NEEDS_CONTEXT.
    If progress cannot continue, return BLOCKED with the concrete blocker.

    Return exactly:
    STATUS: DONE | NEEDS_CONTEXT | BLOCKED
    COMMIT: <sha or none>
    TESTS: <focused commands and observed results>
    CHANGED_FILES: <one file per line, or none>
    CONCERNS: <concerns or none>
```

The parent validates the commit and focused-test evidence before completing the task item.
