<h1 align="center">
  <strong>superharness</strong><br/>
</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/superharness"><img src="https://img.shields.io/npm/v/superharness.svg" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/superharness"><img src="https://img.shields.io/npm/dm/superharness.svg" alt="npm downloads" /></a>
  <a href="https://github.com/Mrlyk/superharness/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/superharness.svg" alt="license" /></a>
</p>

<p align="center">
  <a href="#getting-started">Getting Started</a> &bull;
  <a href="#the-workflow">Workflow</a> &bull;
  <a href="#skills">Skills</a> &bull;
  <a href="#multi-platform-support">Multi-Platform</a> &bull;
  <a href="./README.zh-CN.md">中文文档</a>
</p>

<p align="center">
<sub>Harness your AI coding tools &mdash; a tool-agnostic software engineering workflow engine</sub><br />
  <sub>Works with Claude Code, Codex, Cursor, Qoder</sub>
</p>

## What is this?

Superharness is not another AI coding tool. It's a **workflow program that runs inside your AI tool**. It makes your chosen AI coding agent follow proven software engineering discipline: requirement clarification → task decomposition → TDD implementation → two-axis review → QA validation, all automated.

AI coding tools are powerful, but unconstrained power is dangerous: skipping tests, drifting from requirements, writing code that runs but can't be maintained, declaring "done" without verification. Superharness turns development discipline into mechanically enforced workflows, not suggestions the AI can rationalize away.

Every task runs the same end-to-end workflow with one of two **profiles**, chosen per task: **full** (the default) for substantial feature work, and **lite** (the explicit `[lite]` marker) for small, well-understood changes that only need 1–3 task items and a lighter implementation loop.

<p align="center">
  <img src="./docs/images/superharness-arch-evolution-v2-en.svg" alt="Superharness architecture: a single implement core with on-demand toolkit clusters" width="100%" />
</p>

## Getting Started

```bash
npm install -g superharness
superharness init --platforms claude-code --template frontend
```

Then drive everything through the workflow entry:

```bash
/superharness:go "your requirement or link to spec"
/superharness:go [lite] "a small, well-understood change"
/superharness:go --task {task-id}        # resume an existing task
```

> [!IMPORTANT]
> **To update, run `superharness update` — do NOT re-run `init`.** It first upgrades the global CLI (`npm install superharness@latest -g`), then refreshes the installed skills / agents / hooks and platform configs while preserving `.superharness/spec/`, `config.yaml`, `workflow.md`, and `worktree.yaml`. `--force` resets spec + config (with confirmation); `-y` skips all prompts (CI).

<details>
<summary><strong>Options</strong></summary>

`--template` values:

| Template | Use case |
|----------|---------|
| `frontend` | Web frontend projects |
| `backend` | Backend API services |
| `ai-agent` | AI Agent applications |
| `fullstack` | Full-stack projects |
| `blank` | Empty template, customize yourself |

`--platforms` values: `claude-code`, `cursor`, `codex`, `qoder` (implemented); `gemini`, `copilot` (pending)

Multiple platforms: `--platforms claude-code,cursor`

</details>

## The Workflow

`/superharness:go` drives the complete flow: **interview → PRD → plan → isolate (worktree) → parallel TDD implementation → two-axis review → QA → merge**.

<p align="center">
  <img src="./docs/images/superharness-workflow-panorama-en.svg" alt="Superharness workflow panorama: stages and role division" width="100%" />
</p>

```
/superharness:go "Build a travel planning app"

  1. Interview ── batch-grill-me asks every open question round by round until
     the whole decision frontier is resolved
  2. PRD ── to-prd solidifies the discussion into prd.md + task.json + contract.md,
     self-reviews, and gets your sign-off
  3. Plan ── writing-plans produces seam-first tasks with vertical TDD steps (full profile)
  4. Isolate ── one shared git worktree per task, work off your main branch
  5. Implement ── implement subagents execute ready tasks in parallel waves;
     each wave ends with a typecheck
  6. Review ── two-axis review: a Spec-axis check agent and a Standards-axis
     check agent must both pass
  7. QA ── superharness:qa runs verification; UI changes with browser-verifiable
     behavior go through generated E2E cases (e2e-gen + e2e-verify)
  8. Merge ── finishing-a-development-branch verifies, then merge / PR / keep / discard
```

You only participate during the interview and at explicit approval gates. Small changes don't even need this — the session-start hook injects project conventions into every session, so fixing a bug or tweaking a config is just a normal chat.

### Iron Laws

The core of Superharness is a small set of non-negotiable rules, each with pre-built rebuttals against the AI's rationalization attempts.

| Law | Rule | Typical excuse / Rebuttal |
|-----|------|--------------------------|
| Testing | Tests are mandatory in every profile; public-seam red-before-green | "Too simple to test" / Simple code breaks too, tests take 30 seconds |
| Verification | No completion claims without fresh evidence | "It should pass" / "Should" isn't evidence, run the command |
| Debugging | No fix attempts without root cause investigation | "Let me try changing this" / Blind changes waste time |
| Lifecycle | All task phase/status writes go through the CLI transition service | "I'll just edit task.json" / Hooks and agents never mutate phase by hand |

### Spec System

Project conventions are living documents that evolve with the codebase, not static templates filled once.

- **setup-superharness** (code → spec): scans the project ecosystem (JS/TS, Python, Java/Kotlin, Swift), identifies framework, testing, code quality, and API patterns, writes findings to `.superharness/spec/`, then distills them into `AGENTS.md` / `CLAUDE.md`.
- **learn** (session → spec): durable learnings from each session — corrections, pitfalls, decisions — persist into a topic wiki under `.superharness/spec/learnings/` and load into future sessions. A background learn-summarizer agent consumes observations automatically.
- Records facts ("project uses zustand"), doesn't invent rules ("must use zustand").

### Hooks

| Hook | When | What |
|------|------|------|
| SessionStart | Every AI session start | Injects the using-superharness guide + spec summaries + unfinished task recovery |
| UserPromptSubmit | Every user prompt | Injects turn context and records learning observations |
| Stop | When a turn ends | Optional telemetry sync (disabled by default) |

### QA and Fix Loop

`superharness:qa` is the single entry point for verification. It auto-detects generated E2E cases and runs them through the built-in runner (`superharness e2e verify`), which starts the app, drives a browser agent, and writes `qa-issues.json` plus per-issue evidence. `superharness:fix` reads the issues, fixes each with TDD, and re-runs the authorized QA — repeating until clean or escalating to you.

### Session Recovery

When AI context fills up or a session disconnects, code is safe (git worktree) and progress is safe (task.json). The session-start hook detects unfinished tasks and the AI asks whether to continue or start fresh.

### Observability

Structured events at every key transition in `trace.jsonl`:

```bash
superharness trace --task {task-id}      # Execution path summary
```

Optional anonymous-endpoint telemetry can be enabled in `.superharness/config.yaml` (`telemetry.enabled: true` plus your own `endpoint` / `api_key`). It is **off by default** and sends nothing unless configured.

## Project Structure

```
.superharness/
├── using-superharness.md             # Dispatch protocol (injected by session-start hook)
├── config.yaml                       # Project config
├── workflow.md                       # Workflow overview (human-readable reference)
├── worktree.yaml                     # Worktree config
├── spec/                             # Project conventions (hook injects index.md files)
│   ├── guides/index.md
│   └── learnings/                    # Self-learning topic wiki
├── tasks/
│   └── {MM}-{DD}-{name}/
│       ├── task.json                 # Status, phase, task items
│       ├── prd.md                    # Requirements doc
│       ├── contract.md               # Interface contract
│       └── qa-issues.json            # QA issues
└── trace.jsonl                       # Execution log
```

## Skills

| Category | Skill | Purpose |
|----------|-------|---------|
| Core | `using-superharness` | Dispatch protocol (session-start hook injected) |
| | `setup-superharness` | Scan codebase into spec + AGENTS.md / CLAUDE.md |
| Requirements | `batch-grill-me` | Resolve the whole decision frontier, round by round |
| | `grill-me` | Focused 1–2-question interview engine |
| | `to-prd` | Solidify a resolved discussion into task artifacts |
| Implement | `go` | Main entry: end-to-end workflow orchestration |
| | `writing-plans` | Seam-first plans with vertical TDD steps |
| | `subagent-driven-development` | Parallel implement waves + two-axis review |
| | `executing-plans` | Execute an approved plan inline with checkpoints |
| | `test-driven-development` | RED-GREEN-REFACTOR cycle |
| | `verification-before-completion` | No claims without evidence |
| | `using-git-worktrees` | Isolated development environments |
| | `finishing-a-development-branch` | merge / PR / keep / discard |
| | `reopen-task` | Reopen a completed task for a post-delivery bug |
| Quality | `qa` | Single verification entry, auto-runs E2E when cases exist |
| | `fix` | Read qa-issues.json, TDD fix, re-run QA |
| | `e2e-gen` | Gate + generate E2E cases from PRD / plan / contract |
| | `e2e-verify` | Run E2E cases via the CLI runner + browser agent |
| | `systematic-debugging` | Root cause first |
| | `adversarial-review` | On-demand adversarial review of a PRD or plan |
| Delivery | `to-coder` | Developer-facing efficiency and focus report |
| | `to-tester` | Tester-facing change impact handoff |
| Productivity | `learn` | Persist durable learnings into the topic wiki |
| | `mindmap` | Mermaid visualization server for discussions |

## Agents

| Agent | Purpose | Dispatch |
|-------|---------|----------|
| `implement` | Implement one planned task with lightweight vertical TDD | `Task(subagent_type: "implement")` |
| `check` | Two-axis review (spec compliance / code standards) | `Task(subagent_type: "check")` |
| `debug` | Root cause debugging | `Task(subagent_type: "debug")` |
| `research` | Read-only investigation | `Task(subagent_type: "research")` |
| `learn-summarizer` | Background learning consolidation | Dispatched by the learn gate |
| `adversarial-reviewer` | Adversarial PRD / plan review | Used by `adversarial-review` |

## CLI Commands

| Command | Purpose |
|---------|---------|
| `superharness init` | Initialize a project. Flags: `--platforms <a,b>`, `--template <name>`, `--force` |
| `superharness update` | Upgrade the global CLI, then refresh skills / agents / hooks, **preserving** `.superharness/spec/` and user configs |
| `superharness task` | Task lifecycle: list, transition, item start / finish |
| `superharness trace` | Execution path summary for a task |
| `superharness e2e` | E2E case tooling: parse, calibrate, verify |
| `superharness qa` | QA orchestration used by the qa skill |
| `superharness review` | Review provider runtime used by adversarial-review |
| `superharness telemetry` | Manual telemetry sync (no-op unless enabled) |

## Multi-Platform Support

One set of skill source files; `superharness init` adapts format and paths per platform.

| Platform | Skill Directory | Agent Directory | Hooks |
|----------|----------------|-----------------|-------|
| Claude Code | `.claude/commands/superharness/` | `.claude/agents/` | `.claude/settings.json` |
| Codex | `.agents/skills/` + `.codex/skills/` | `.agents/` | `.codex/hooks.json` |
| Cursor | `.cursor/skills/` | — | `.cursor/hooks.json` |
| Qoder | `.qoder/skills/` | — | `.qoder/hooks.json` |

Gemini CLI and GitHub Copilot are pending; the CLI keeps the platform values and prints a not-yet-implemented notice.

## Acknowledgements

Superharness is built on [Superpowers](https://github.com/obra/superpowers) (MIT) and draws workflow infrastructure from [Trellis](https://github.com/Mindfold/trellis).

**Inherited from Superpowers**: SKILL.md format, the Iron Laws (TDD / Verification / Debugging), interview → plan → subagent-driven-development workflow, HARD-GATE, rationalization rebuttal system, two-stage review.

**Architectural differences**:

| Dimension | Superpowers | Superharness |
|-----------|------------|-------------|
| Delivery | Claude Code plugin | npm package + CLI, tool-agnostic |
| Platforms | Primarily Claude Code | 4 implemented platforms with unified adaptation |
| Task system | — | task.json lifecycle CLI + trace.jsonl + session recovery |
| QA | — | E2E generation + browser-agent verification + TDD fix loop |
| Learning | — | Automatic durable learnings wiki, hook-injected each session |

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Language | TypeScript / Node.js 20+ |
| CLI | commander |
| Build | tsup |
| Test | vitest |
| Hooks | TS → tsup compile → node execute |

## License

MIT License
