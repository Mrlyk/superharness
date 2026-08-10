---
name: adversarial-review
description: "Run an on-demand adversarial review of an already-written PRD or Plan by dispatching the adversarial-reviewer subagent."
---

# Adversarial Review

Use this skill only from the existing post-commit PRD review gate or the Plan execution handoff. The caller supplies the task-id and target (`prd` or `plan`); the user chooses only whether to review.

Read `.superharness/config.yaml`. When `review.mode` is `off`, return to the caller without showing a review option. The supported first-phase values are `off` and `on-demand`.

## Inputs and Boundaries

- Require a task-id and a target of `prd` or `plan` from the calling workflow. Derive every other runtime argument yourself.
- The reviewer is always the installed `adversarial-reviewer` subagent. Its model is pinned at install time; never ask the user to pick a reviewer, model, round, timeout, schema, or session parameter.
- The user chooses only whether to start the review. If the `adversarial-reviewer` subagent is not installed, report that `superharness update` restores it and return to the calling gate.
- This skill is self-contained. Do not read a prompt, schema, or other attachment from this skill directory at runtime.

## Context Contract

Assemble the reviewer context yourself and pass every file location as an absolute path inside the dispatch prompt:

- PRD context contains only `prd.md`, `contract.md`, and the original requirement summary from `workflow:start` in the task `trace.jsonl`.
- Plan context contains only `plan.md`, `prd.md`, `contract.md`, and every `.superharness/spec/*/index.md` as absolute paths sorted by path.
- Do not pass `task.json` as reviewer context.

## Run a Round

Each round dispatches one fresh `adversarial-reviewer` subagent — never reuse a previous review session. The dispatch prompt carries the target, the context paths above, and, on a rebuttal round, the serialized rebuttal. The subagent is read-only and returns one JSON object: `verdict` (`approved` or `revise`), `position` (`initial`, `maintain`, or `withdraw`), `summary`, and `findings` with `id`, `severity`, `title`, `evidence`, and `recommendation`.

A dispatch failure or unparseable output never counts as approval. Show the concrete error and let the user continue without review or retry later.

Whenever a round is shown to the user, render the structured result instead of dumping raw JSON. Translate labels into the user's current language while preserving finding ids and severity values. Use this shape for a `revise` result:

```text
### PRD adversarial review — revision required
- Reviewer: adversarial-reviewer subagent
- Round: 1
- Summary: The payment failure path has no verifiable acceptance criteria.

Findings:
- [high] F1 — Missing payment failure behavior
  - Evidence: prd.md defines only the successful payment result; contract.md has no rejected-payment assertion.
  - Recommendation: Add the rejected state, user-visible result, and matching acceptance criterion.
```

For `approved`, keep Reviewer, Round, and Summary, followed by `Findings: none`. Do not hide a finding because it will be accepted automatically. During a rebuttal round, show the reviewer position and drafting-model response in the same structure before reporting convergence or requesting user resolution.

## Resolve a Round

- `approved` (or every disputed finding withdrawn): report the summary, then return to the calling user gate.
- `revise`: inspect every finding against the current documents before choosing the accept or reject branch. If at least one finding is supported, use the accept branch for the supported set and report any remaining disputed findings to the user at the calling gate. Use the automatic reject branch only when no finding is accepted.

### Accept Findings

Accept a finding only when its claim and evidence are supported by the current documents. Apply the smallest coherent correction:

- For target `prd`, update `prd.md` and synchronize `contract.md`. Compare the PRD H1 before and after the edit; update `task.json.title` only when the PRD title changed. Do not change other task metadata.
- For target `plan`, update only `plan.md`. Do not modify `prd.md`, `contract.md`, or `task.json`.

Self-review the changed documents, stage only the files allowed above, and commit the accepted revision. Do not re-review accepted findings. Return to the calling gate so the user can review and approve the revised document.

### Reject Findings

Reject a finding only with explicit evidence from the current documents and a concrete drafting-model response. Serialize the disputed finding or findings into the three required rebuttal strings — `finding`, `evidence`, and `response` — and dispatch a fresh `adversarial-reviewer` subagent with the original context plus that rebuttal JSON. Keep finding ids stable across rounds.

Treat the reviewer's `position` as authoritative: `withdraw` on every disputed finding ends the review as approved; `maintain` continues the disagreement.

## Three-Round Limit and User Decision

Automatic review has a maximum of three rounds across the initial review and rebuttals. When round 3 still returns `revise`, stop immediately. Do not dispatch a fourth round.

Persist the halt before asking for a decision by appending one line to the task's `trace.jsonl`:

```json
{"ts":"<ISO time>","phase":"<current phase>","event":"review:halt","detail":"target=<target> round=3"}
```

Show the reviewer finding and the drafting model rebuttal side by side, including their document evidence, then ask the user to choose which position governs the document. Do not dispatch the subagent again.

If the user accepts the reviewer position, apply and commit the same target-specific edits first. If the user accepts the drafting model rebuttal, leave the documents unchanged. In both cases persist the final decision by appending:

```json
{"ts":"<ISO time>","phase":"<current phase>","event":"review:resolve","detail":"target=<target> choice=<reviewer|author>"}
```

Return to the calling gate after the resolution is recorded.
