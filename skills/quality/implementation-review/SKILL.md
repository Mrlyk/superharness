---
name: implementation-review
description: Review completed, meaningful code changes through separate
  requirements-compliance and code-quality axes when the user requests review or
  independent confidence is valuable before handoff or merge.
activation:
  policy: agent-auto
  reason_codes:
    - implementation-review-requested
    - meaningful-change-ready
    - high-risk-change
    - pre-handoff-review
side_effects:
  - none
task:
  materialize: optional
requires: []
---

# Implementation Review

Review implemented code through two independent axes: requirements compliance and code quality. The review is read-only, optional, and stage-free.

Tests protect behavior and TDD seeks a small implementation. Review judges whether the change reduces maintained code, coupled decisions, and caller obligations while keeping the required rules clear. Passing tests and a shorter diff do not establish that by themselves.

Use existing Task-backed evidence when present; Taskless changes use the settled request, current conversation, repository guidance, and Git change. PRD and Plan challenges route to `adversarial-review`.

## Comparison point

Review one exact scope from one fixed base. Prefer a user-supplied base, then Task-backed evidence, then the repository merge base. Include committed, staged, unstaged, and untracked implementation files; ask when the base or requirements source remains ambiguous.

Before review, verify that the base resolves, the diff is non-empty, and total changed lines do not exceed 12000. Ask the user to split a larger scope instead of sampling it.

Read the complete diff, changed tests, settled request and acceptance criteria, task evidence, repository instructions, and applicable `.superharness/spec/` guidance. Approved product and architecture decisions are fixed inputs.

## Independent axes

Use separate read-only subagents in parallel when available so neither axis shapes the other's findings. Prefer the `check` role when the host provides it; otherwise give ordinary subagents the read-only scope and the review criteria below. Give both the same exact base, changed paths, diff scope, and source paths. When subagents are unavailable, perform two explicitly separated passes with those boundaries.

- **Requirements axis:** find missing or partial requirements, scope creep, misunderstood acceptance criteria, and implementation errors. Cite the requirement source for every finding.
- **Code-quality axis:** find correctness risks, repository convention violations, error handling, naming, decomposition, type safety, and test quality. Repository rules override the smell baseline; smells remain judgement calls, tooling-enforced style is outside review, and tautological tests are invalid evidence.

When the fixed diff contains React, JSX, TypeScript, or JavaScript application code, the code-quality axis must read [React/TypeScript review](references/react-typescript.md) in full and apply only the lanes supported by the changed stack. Reuse current `.superharness/spec/` Golden Files and module boundaries when present. If an interaction or shared-state sequence needs end-to-end tracing, call the Skill tool with "click-path-audit" and keep its evidence in this same code-quality report; do not create another review axis or silently change the fixed base.

Use Mysterious Name, Duplicated Code, Feature Envy, Data Clumps, Primitive Obsession, Repeated Switches, Shotgun Surgery, Divergent Change, Speculative Generality, Message Chains, Middle Man, and Refused Bequest as the smell baseline.

## Is the simplification justified?

Keep this check inside the existing code-quality axis. Trace the changed entry point, real callers, and decision owner. For changes crossing domain, persistence, effect, or lifecycle boundaries, or replacing a module, read [simplicity review](references/simplicity.md).

- **Removal:** name the unnecessary layer, duplicated decision, flag, or caller obligation and explain how its removal preserves the current contract.
- **Transfer:** check whether apparent savings move validation, sequencing, failure handling, or hidden state onto other callers. Cite the actual path and the decision that now needs extra knowledge.
- **Retention:** identify the invariant or caller protected by necessary checks, states, and boundaries. A larger local implementation can reduce total coordination; a shorter one can increase it.

For each simplicity finding, cite the concrete reading or change burden and a local alternative that preserves behavior. Keep maintainability evidence distinct from runtime defects and apply the stack reference's matching evidence rules. Do not require a framework, broad rewrite, or new abstraction just to remove repeated lines.

Local readability or deletion suggestions default to Minor. A blocking grade needs a demonstrated contract risk, inconsistent invariant ownership, unsafe effect boundary, or explicit project-rule violation; the desire for less code alone cannot justify Major. Briefly report the simplicity tradeoff, including necessary complexity worth keeping. Zero findings is valid. Recheck applicable behavior on any revision produced by a fix.

## Verdict

Each axis returns `PASS` or `FAIL` under 400 words. Grade findings `Critical`, `Major`, or `Minor`, and include file and line, concrete evidence, expected behavior, and a focused fix direction. Critical and Major findings block the verdict; Minor findings remain visible.

Present both reports separately in their original ordering. State the reviewed base, HEAD, dirty status, and overall verdict. Any later code change makes the verdict stale and requires review of the new diff or affected blast radius.
