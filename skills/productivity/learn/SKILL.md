---
name: learn
description: Validate and persist durable project learnings into
  .superharness/spec/learnings/. Use when a correction, verified conflict,
  recurring pitfall, or undocumented project convention should be preserved.
  Observation may be automatic; repository writes require confirmed evidence.
activation:
  policy: suggest-only
  reason_codes:
    - durable-signal
    - learning-confirmed
side_effects:
  - filesystem-write
task:
  materialize: none
requires: []
---

# Learn

This capability validates and commits durable knowledge into `.superharness/spec/learnings/`. It can consume candidate `learn:signal` events when a project trace exists, or confirmed evidence from the live conversation when invoked alone. Create only the learning output directories needed for a confirmed write.

## Process

1. Join candidate `learn:signal` events to their prompt references and include the live session evidence.
2. Verify each candidate against code, docs, any existing specs and learnings, and recent history. Drop unverified inference, one-off details, generic knowledge, and facts already carried by the repository. Validate cross-repository conventions against existing domain maps and the participating checkouts..
3. Choose one verdict: Save, Improve then Save, Absorb into an existing carrier, or Drop.
4. Create or merge one kebab-case topic page with Trigger, Action, Why, and Evidence sections. Confidence derives from evidence count; explicit durable user rules may use 0.9.
5. Rebuild `learnings/index.md` with topics at confidence 0.7 or higher.
6. Preserve processing snapshots on failure and update learn state only after all writes succeed.

## Claim project observations

Use the same single-flight protocol as the `learn-summarizer` agent when a project trace exists:

1. Generate a unique owner id and atomically create `.superharness/learn-summarizer.lock` as a strict single-flight lock. If it exists, inspect its heartbeat and report that learning is already running. Never automatically remove a stale lock; report it for explicit recovery because another generation may still be running.
2. After claiming, write the owner id and current ISO timestamp to `.superharness/learn-summarizer.lock/heartbeat`. Refresh the heartbeat before and after every major stage, and verify your owner before each write. Stop without changing state when ownership differs.
3. Create `.superharness/trace.archive/` when needed. Atomically rename every legacy `rotated-*.jsonl` snapshot to `processing-rotated-*.jsonl`, then list all `processing-*.jsonl` snapshots oldest first. If any exist, resume those snapshots and leave the active trace for the next run.
4. When no processing snapshot exists, atomically move `.superharness/trace.jsonl` to `.superharness/trace.archive/processing-<timestamp>.jsonl` before reading it. Hooks can then create a fresh active trace for the next batch.
5. Treat every complete JSONL record in the selected processing snapshots as the current batch. Join `learn:signal` entries to `user:prompt` entries by their shared `ref`. Ignore a malformed final fragment and preserve it for inspection.

Continue with live session context when no project trace exists; this path has no processing snapshots or summarizer state to update. For a claimed trace batch, after all writes succeed, rename consumed snapshots to `processed-<timestamp>.jsonl`. While still holding the strict summarizer lock, re-read `.superharness/learn-state.json` when present, set `lastSummaryTs`, clear legacy `nudgedAt`, preserve other keys, and write through a temporary file under `trace.archive/` followed by atomic rename. Verify your owner before removing the summarizer lock in final cleanup — including when no durable learning qualified.

When a dropped or absorbed candidate shows that a proper document (`docs/`, `AGENTS.md`, spec files) should change, append one suggestion line to `.superharness/spec/learnings/pending-doc-updates.md` (create it when missing) instead of editing those documents directly; they change through `setup-superharness` review.

## Topic page format

Write or merge `.superharness/spec/learnings/<topic>.md` (lowercase kebab-case) instead of creating duplicate pages. Each page uses this frontmatter followed by `## Trigger` (one line), `## Action` (1-2 imperative sentences), `## Why`, and `## Evidence` (one reference per line):

```yaml
---
topic: <topic name>
tags: [<area>]
confidence: <0.3|0.5|0.7|0.85|0.9>
evidence: <integer>
last_seen: <YYYY-MM-DD>
---
```

Derive `confidence` from the `evidence` count; never assign it by judgment alone:

- `0.3`: tentative signal without a confirmed correction
- `0.5`: exactly 1 confirmed evidence event (one explicit correction or clarification)
- `0.7`: 2 independent evidence events
- `0.85`: 3 or more independent evidence events
- `0.9`: the user explicitly states a durable rule such as "remember this" or "always do this"

One contradicting evidence event or long-term lack of recurrence moves confidence down one band; record the event in `## Evidence` either way. Merge new evidence into the existing rule, remove superseded guidance, and keep the page denser than the source material. Add `[[topic]]` links when another learning directly explains or constrains the rule. A `promoted_to: <spec-file>` frontmatter field marks a rule that `setup-superharness` has promoted into spec proper; keep merging evidence and keep the field in place.

Observation is write-free. A confirmed learning may be persisted without creating a task or changing the current task's lifecycle.
