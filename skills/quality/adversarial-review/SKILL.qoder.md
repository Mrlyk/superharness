---
name: adversarial-review
description: Dispatch a fresh read-only subagent after the user explicitly
  requests an independent review of current Task-backed evidence in Qoder.
activation:
  policy: explicit-only
  reason_codes:
    - adversarial-review-requested
side_effects:
  - filesystem-write
task:
  materialize: required
requires: []
---

# Adversarial Review for Qoder

Dispatch a fresh read-only subagent against current Task-backed evidence. Use the `adversarial-reviewer` role when installed, otherwise an ordinary host subagent with the contract below. Review is optional and creates no workflow stage.

## Process

1. Resolve the task, target, and absolute context paths. When needed, run `superharness task create {task-id} --title "{title}" --json` to create the evidence directory on demand and attach the supplied target document.
2. Dispatch one fresh read-only reviewer per round. Context includes task identity, optional plan, Git diff, and any existing spec indexes.
3. Accept parsed output from a successful dispatch, then present structured verdict, finding ids, severity, evidence, and recommendations.
4. Apply only supported findings with the smallest coherent edit, then bind follow-up review to the updated documents.
5. Preserve the review result in `reviews/`. Stop after three unresolved rounds and ask the user which position governs.

The installed `adversarial-reviewer` role retains its configured model. An ordinary subagent uses the host's existing model settings; never ask the user to pick a model, round, timeout, schema, or session parameter. If the host cannot dispatch subagents, report that independent review is unavailable and return without a verdict.

## Run a Round

Each round dispatches one fresh read-only reviewer — never reuse a previous review session. The dispatch prompt carries the target, the context paths, and, on a rebuttal round, the serialized rebuttal. Require the reviewer to inspect the complete target and cited code, challenge unsupported assumptions with file evidence, preserve approved product decisions, and make no edits. The subagent returns one JSON object: `verdict` (`approved` or `revise`), `position` (`initial`, `maintain`, or `withdraw`), `summary`, and `findings` with `id`, `severity`, `title`, `evidence`, and `recommendation`.

A dispatch failure or unparseable output never counts as approval. Show the concrete error and let the user continue without review or retry later.

Whenever a round is shown to the user, render the structured result instead of dumping raw JSON. Translate labels into the user's current language while preserving finding ids and severity values. Use this shape for a `revise` result:

```text
### PRD adversarial review — revision required
- Reviewer: <actual reviewer role>
- Round: 1
- Summary: The payment failure path has no verifiable acceptance criteria.

Findings:
- [high] F1 — Missing payment failure behavior
  - Evidence: prd.md defines only the successful payment result; contract.md has no rejected-payment assertion.
  - Recommendation: Add the rejected state, user-visible result, and matching acceptance criterion.
```

For `approved`, keep Reviewer, Round, and Summary, followed by `Findings: none`. Do not hide a finding because it will be accepted automatically. During a rebuttal round, show the reviewer position and drafting-model response in the same structure before reporting convergence or requesting user resolution.

## Resolve a Round

- `approved` (or every disputed finding withdrawn): report the summary to the user.
- `revise`: inspect every finding against the current documents before choosing the accept or reject branch. If at least one finding is supported, use the accept branch for the supported set and report any remaining disputed findings to the user. Use the automatic reject branch only when no finding is accepted.

### Accept Findings

Accept a finding only when its claim and evidence are supported by the current documents. Apply the smallest coherent correction:

- For target `prd`, update `prd.md` and synchronize `contract.md`. Compare the PRD H1 before and after the edit; update `task.json.title` only when the PRD title changed. Do not change other task metadata.
- For target `plan`, update only `plan.md`. Do not modify `prd.md`, `contract.md`, or `task.json`.

Self-review the changed documents, stage only the files allowed above, and commit the accepted revision. Do not re-review accepted findings.

### Reject Findings

Reject a finding only with explicit evidence from the current documents and a concrete drafting-model response. Serialize the disputed finding or findings into the three required rebuttal strings — `finding`, `evidence`, and `response` — and dispatch a fresh read-only reviewer with the original context plus that rebuttal JSON. Keep finding ids stable across rounds.

Treat the reviewer's `position` as authoritative: `withdraw` on every disputed finding ends the review as approved; `maintain` continues the disagreement.

## Three-Round Limit and User Decision

Automatic review has a maximum of three rounds across the initial review and rebuttals. When round 3 still returns `revise`, stop immediately. Do not dispatch a fourth round.

Persist the halt before asking for a decision by appending one line to the task's `trace.jsonl`:

```json
{"ts":"<ISO time>","event":"review:halt","detail":"target=<target> round=3"}
```

Show the reviewer finding and the drafting model rebuttal side by side, including their document evidence, then ask the user to choose which position governs the document. Do not dispatch the subagent again.

If the user accepts the reviewer position, apply and commit the same target-specific edits first. If the user accepts the drafting model rebuttal, leave the documents unchanged. In both cases persist the final decision by appending:

```json
{"ts":"<ISO time>","event":"review:resolve","detail":"target=<target> choice=<reviewer|author>"}
```
