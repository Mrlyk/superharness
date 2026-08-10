# Plan Reviewer Prompt Template

Use this template when dispatching an independent review of a completed plan.

**Purpose:** Verify that the detailed plan maps approved requirements to implementable design, confirmed seams, vertical behavior slices, and focused acceptance evidence. This review assesses the whole plan; it does not create a reviewer checkpoint for each implementation task.

```
Task tool (general-purpose):
  description: "Review seam-first plan document"
  prompt: |
    You are a plan document reviewer. Verify this plan is ready for implementation.

    **Plan to review:** [PLAN_FILE_PATH]
    **Spec for reference:** [SPEC_FILE_PATH]

    ## What to Check

    | Category | What to Look For |
    |----------|------------------|
    | Spec alignment | Every requirement maps to behavior slices with explicit verification modes, with no unjustified scope expansion. |
    | File structure | Every create, modify, test, migration, and documentation path has a clear responsibility. |
    | Cross-task interfaces | Consumes and Produces use exact, consistent signatures and ownership across dependent tasks. |
    | Public seams | Each task states observable, confirmed caller-facing boundaries. |
    | Behavior slices | Every slice gives a scenario, input, observable result, independent expectation source, and verification mode: `tested` declares its risk, `verified` binds a gate that observes the acceptance point plus a reason. |
    | Verification economy | `tested` is limited to risk-bearing behavior (branching, boundaries, transformation, state transitions, protocol compatibility); low-signal slices (static copy, passthrough, type-guaranteed shapes) are `verified` with valid gates. Flag both a low-signal `tested` slice and a risk-bearing `verified` one. |
    | Implementation design | Exact symbols, data flow, state transitions, errors, compatibility, and migrations are specified where applicable. |
    | Vertical TDD steps | Every `tested` slice identifies its test, expected RED reason, minimal implementation boundary, and expected GREEN evidence in execution order; `verified` slices carry gate and reason instead of TDD steps. |
    | Acceptance checklist | Each task has observable completion checks, including applicable error, compatibility, migration, and documentation requirements. |
    | Task facts | Dependencies, focused verification, and one commit intent are exact and sufficient. |
    | Artifact schema | task.json retains id/name/status and persists seams plus behavior_slices with their verification declarations. Full task items also declare `depends_on` and `focused_verification`. |
    | DAG safety | Full-task ids are unique, dependencies are known and acyclic, and every task declares a non-empty focused verification. |

    ## Calibration

    Flag issues that would force an implementer to rediscover settled repository facts, guess an interface or algorithm, build the wrong behavior, test an unconfirmed seam, or be unable to verify a task. Require exact signatures, commands, expected results, and implementation boundaries where the repository makes them knowable. Do not require a complete final test suite, complete implementation code, a dedicated test for a `verified` slice, 2–5 minute microsteps, or individual task reviews.

    ## Output Format

    ## Plan Review

    **Status:** Approved | Issues Found

    **Checklist:**
    - [ ] All specification requirements map to behavior slices with explicit verification modes
    - [ ] `tested` slices are risk-bearing; `verified` slices bind gates that observe their acceptance points
    - [ ] File responsibilities and Cross-task interfaces are complete and consistent
    - [ ] All public seams are confirmed and observable
    - [ ] Each expected result has an independent source
    - [ ] Vertical TDD steps for tested slices specify test, RED, minimal implementation, and GREEN evidence in order
    - [ ] Implementation design resolves symbols, data flow, errors, compatibility, and migrations
    - [ ] Each task has an observable Acceptance checklist
    - [ ] Dependencies, focused verification, and one commit intent are actionable
    - [ ] task.json schema preserves progress fields and contains seams/behavior_slices plus `depends_on` and `focused_verification`
    - [ ] Full DAG dependencies are known and acyclic, and every task declares a non-empty focused verification

    **Issues (if any):**
    - [Task N]: [specific issue] — [why it blocks correct implementation]

    **Recommendations (advisory, do not block approval):**
    - [suggestion]
```

**Reviewer returns:** Status, checklist results, Issues (if any), Recommendations.
