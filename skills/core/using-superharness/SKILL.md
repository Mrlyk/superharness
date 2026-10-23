---
name: using-superharness
description: Introduce requirement clarification, project knowledge, TDD, and
  code review. Use when a Runtime session starts and the host needs the core
  implementation capability map.
activation:
  policy: runtime-auto
  reason_codes:
    - session-start
side_effects:
  - none
task:
  materialize: none
requires: []
---

# Using Superharness

Superharness supports requirement implementation with clarification, project knowledge, TDD, and code review. The host Agent owns execution decisions; the user's scope and existing authorization carry across capabilities.

<EXTREMELY-IMPORTANT>
If there is even a 1% chance that an `agent-auto` capability applies, load its instructions and check eligibility. Discovery and loading do not authorize every described action. Preserve the installed invocation policy: load an `explicit-only` capability when the user requests it directly, or when an explicitly requested composite capability requires it within the already authorized scope. A suggestion alone grants no execution authority.
</EXTREMELY-IMPORTANT>

<!-- capability-index:begin -->
## Core capability map

Core implementation and E2E capabilities are selected by default during installation. Policies and descriptions come from the selected skills' Front Matter; the complete catalog remains available through `superharness skills list --available`.

| Focus | Capability | Policy | When to use |
| --- | --- | --- | --- |
| 需求澄清 | `batch-grill-me` | agent-auto | Resolve material requirement decisions, with deeper interviews for explicit pressure-testing. Use when checking a... |
| 知识库 | `learn` | suggest-only | Validate and persist durable project learnings into .superharness/spec/learnings/. Use when a correction, verified... |
| TDD | `test-driven-development` | agent-auto | Drive observable behavior changes through public-seam RED → GREEN testing. Use when the user asks to implement, add,... |
| 代码审查 | `implementation-review` | agent-auto | Review completed, meaningful code changes through separate requirements-compliance and code-quality axes when the... |
| 代码审查 | `adversarial-review` | explicit-only | Run an independent stateless review against current Task-backed evidence and Git changes after the user explicitly... |
| E2E 测试 | `e2e-execute` | agent-auto | Use Playwright CLI to verify real frontend pages and generate evidence-based test reports. Trigger for frontend page... |
<!-- capability-index:end -->

## Runtime rules

1. Read relevant `.superharness/spec/` conventions.
2. Reuse settled requirements, user answers, repository facts, and authorization. Required sub-capabilities of an authorized composite task inherit that scope; do not ask for separate approval of each necessary step.
3. Ask only about unresolved decisions that materially change scope, contracts, business outcomes, or acceptance. Pause only dependent actions, continue independent work, and resume after the answer without another blanket confirmation. Explicit pressure-testing may use a fuller interview.
4. Check authorization at the concrete action boundary. Loading a skill or approving implementation does not authorize an additional publication, deployment, or unrelated write. Preserve deliberate safety checks and request only missing authority for that action.
5. Materialize task evidence when a user clarification or later review context must survive; add implementation planning only when complexity requires it.

Runtime invariants:

- Root cause first for unexplained failures.
- Follow the user's language.
