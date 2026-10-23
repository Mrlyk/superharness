---
name: batch-grill-me
description: Resolve material requirement decisions, with deeper interviews for
  explicit pressure-testing. Use when checking a new or changed requirement or
  fix for unresolved scope, contract, business-outcome, or acceptance decisions,
  or when the user requests a grill or pressure-test.
activation:
  policy: agent-auto
  reason_codes:
    - new-requirement
    - requirement-change
    - problem-fix
    - requirement-ambiguous
    - requirement-pressure-test
    - thinking-pressure-test
    - grill-trigger
side_effects:
  - none
task:
  materialize: optional
requires: []
---

# Requirement Clarification

Aim for the smallest complete solution to the current requirement. Do not overdesign. Apply this boundary to both targeted clarification and explicit pressure-testing.

## Check eligibility first

Reuse the current request, earlier answers, approved scope, and relevant repository evidence. Read `.superharness/spec/learnings/index.md` when present and only the relevant topic pages. Settled decisions remain settled.

For ordinary implementation and fixes, check whether any unresolved choice would materially change scope, a contract, a business outcome, or acceptance. If none remains, continue the authorized work immediately: no interview, decision-tree exhaustion, or final confirmation is required. Resolve routine implementation details from evidence and the existing scope.

Find environmental facts through available tools, repository code, or a read-only sub-agent. For cross-repository facts, read existing maps and known checkouts. Ask the user only for a consequential decision or a necessary fact that this investigation cannot establish.

## Targeted clarification

Ask only the material unresolved questions and explain which action depends on each answer. Include a recommended answer when the evidence supports one. Batch independent questions; defer questions whose prerequisites are still open. Pause the dependent action and continue work that the answer cannot change.

After the user answers, incorporate the decision and continue within the existing authorization. Ask a follow-up only if the answer exposes another material unresolved choice. Do not turn the answer into a new request for permission to implement or to call a required sub-capability.

Prefer existing behavior and simple, reversible defaults for routine implementation details. Ask about unresolved business choices or concrete correctness risks that could prevent the current requirement from being met. Skip hypothetical future scale, extensibility, and generic hardening unless the user requests them or current evidence makes them necessary. Do not turn optional improvements into prerequisites.

## Explicit pressure-test

Use the fuller interview below when the user explicitly asks to grill or stress-test a plan, decision, or idea. Use a **design tree** to track dependencies between material decisions. Prune branches that cannot change the current outcome, scope, correctness, or acceptance; do not enumerate every possible branch.

Check for blind spots only where they could affect the current requirement:

- **Unknown knowns** — implicit business expectations that would change delivery or acceptance. Make consequential assumptions explicit; reuse settled answers and repository conventions.
- **Unknown unknowns** — overlooked risks or alternatives supported by the stated goal or current evidence. Explain the concrete consequence before asking; speculative possibilities alone do not justify another branch.

Work the tree in **rounds**. The **frontier** contains only material unresolved decisions whose prerequisites are already settled. Ask those independent questions together: number each question and give your recommended answer. Then wait for the user's answers before the next round.

Each question must use this format:

```text
**Q1** - **<question title>**: <question body, which may span multiple paragraphs and include multiple choices>

**Recommended answer:** <your recommended answer>
```

After each answer, check whether any material decision still blocks a workable plan. Ask another round only for those decisions. A question whose answer depends on another question still open in this round belongs to a *later* round, not this one.

Finish as soon as the current goal, scope, and acceptance are clear enough to implement, or the user ends the interview. Do not keep expanding the tree for completeness. Summarize settled decisions and any remaining blockers; never silently assume a consequential answer just to shorten the interview. A request only to discuss or pressure-test authorizes that discussion; implementation requires its own scope authorization. If implementation is already authorized and the user has not reserved a final approval, continue without another blanket confirmation. Preserve an explicit request to confirm the plan before coding.
