# Superharness 4.0

Install engineering skills for Claude Code, Codex, Cursor and Qoder.

[简体中文](README.zh-CN.md) · [npm](https://www.npmjs.com/package/superharness) · [Changelog](CHANGELOG.md) · [MIT License](LICENSE)

Superharness packages requirement clarification, implementation, testing, review and handoff as independent skills. Choose the capabilities you need; your coding agent applies them using project conventions, confirmed decisions and verification results.

![Superharness 4.0 architecture](docs/images/superharness-architecture-en.svg)

## Quick start

Requires Node.js 20+ and npm. Task evidence and worktree commands also use Git.

```bash
npm install -g superharness
superharness skills add
```

Choose skills and hosts interactively. Installation defaults to your user directory. For a noninteractive installation:

```bash
superharness skills add implement --agent codex --yes
superharness skills add batch-grill-me writing-plans --agent claude-code --yes
superharness skills add e2e-execute --agent codex --project /path/to/project --yes
```

`implement` includes TDD and implementation review. E2E provisions pinned Playwright CLI, Playwright Test, axe and matching browsers. Chrome DevTools debugging installs its public npm companion. Other resources follow each selected skill's dependencies.

Reopen your coding agent, describe the task, or invoke `superharness-<skill-name>` explicitly. The installer manages skill directories; save any manual edits before replacing an installation.

## What changed in 4.0

- **Global by default.** Use skills across projects without initialization. Select `--project [path]` for project scope.
- **Independent capabilities.** Choose from 23 installable skills with dependency resolution and manifest-based updates and removal.
- **Shared discovery.** Codex and Qoder share `.agents/skills`; removing one host preserves files still used by the other.
- **Proportional task evidence.** Small changes can proceed directly. Record a task and plan when decisions must survive a conversation; use worktrees when isolation is needed.
- **Lightweight E2E.** Use the newer Playwright CLI workflow, project tests and fixtures, with screenshots, videos, request/response evidence and honest failure results.
- **No usage reporting.** Telemetry, invocation collection and background synchronization are removed. Context hooks read local project rules and installed skill guidance. Project-local learning records remain available when the learning skill is selected.

## Installation and updates

| Action | Command |
| --- | --- |
| Browse available skills | `superharness skills list --available` |
| List global installations | `superharness skills list` |
| List project installations | `superharness skills list --project /path/to/project` |
| Install a category | `superharness skills add --category quality --agent codex --yes` |
| Refresh skills with the current CLI | `superharness skills update --yes` |
| Upgrade the CLI and global skills | `superharness update --yes` |
| Upgrade the CLI and a project | `superharness update --project /path/to/project --yes` |
| Remove a skill | `superharness skills remove batch-grill-me --agent codex` |

Categories: `core`, `requirements`, `implement`, `quality`, `delivery`, `productivity`.

Global `skills add` replaces the selected skill directories, including manually edited copies. Project installation, updates and removal preserve unowned or modified skills and report conflicts. Updates refresh existing skills; install newly required dependencies with `skills add <main-skill>`.

### Migrating an existing project

The public `init` command is retired. Upgrade the CLI, then explicitly refresh an existing 2.x project. Project conventions, tasks and user configuration are retained; active legacy tasks require migration confirmation.

```bash
npm install -g superharness@latest
superharness update --project /path/to/project
superharness skills migrate --project /path/to/project --dry-run
superharness skills migrate --project /path/to/project
```

Migration installs and verifies global replacements before removing recorded project skills and managed hooks. It preserves manual edits, unowned files, custom hooks and historical task evidence.

## Capabilities

| Purpose | Skills |
| --- | --- |
| Requirements and planning | `batch-grill-me`, `writing-plans`, `tech-spec-html` |
| Implementation and isolation | `implement`, `test-driven-development`, `using-worktrees` |
| Review and diagnosis | `implementation-review`, `adversarial-review`, `systematic-debugging`, `chrome-devtools-debugging` |
| Page and component testing | `e2e-execute`, `playwright-cli`, `browser-qa`, `click-path-audit`, `react-testing` |
| Explanation and handoff | `show-me-the-code`, `draw-tech-svg`, `to-coder`, `to-tester`, `writing-self-test` |
| Project context and continuity | `setup-superharness`, `learn`, `new-context` |

![Work and verification](docs/images/superharness-workflow-en.svg)

Each skill declares its invocation policy. Automatic matches still check eligibility; explicit skills require a user request. An installed dependency is not evidence of execution, and a generated report is not evidence of a passing test.

## Playwright page testing

E2E applies to real frontend pages and full-stack changes that affect frontend behavior. CLI, library and backend work uses the relevant command, API or integration tests.

```bash
superharness skills add e2e-execute --agent codex --yes
superharness e2e doctor
superharness e2e cli -- -s=example open http://localhost:3000
superharness e2e cli -- -s=example snapshot
superharness e2e cli -- -s=example close
superharness e2e report /path/to/run/results.json
```

Use fresh snapshots to locate controls, perform actions and assertions, and retain actual command output. Follow the [results format](skills/quality/e2e-execute/references/cli-report.md), then generate HTML and deliver its attachments. The report counts passed, failed, blocked and unexecuted cases. Exit codes: `0` for all recorded cases passed, `1` for failure, blockage or unexecuted cases, `2` for invalid input or generation errors. The generator summarizes records; it does not run a browser.

There is no proprietary executor, source fingerprint, frozen manifest or domain knowledge requirement. Use project fixtures for Mock data and state those boundaries in the report.

## Host directories

| Host | Global skills | Project skills |
| --- | --- | --- |
| Claude Code | `~/.claude/skills/superharness-*` | `.claude/skills/superharness-*` |
| Codex | `~/.agents/skills/superharness-*` | `.agents/skills/superharness-*` |
| Qoder | `~/.agents/skills/superharness-*` | `.agents/skills/superharness-*` |
| Cursor | `~/.cursor/skills/superharness-*` | `.cursor/skills/superharness-*` |

The installer registers local context hooks and companion agents in native host configuration. Legacy Runtime projects retain their supported layout until migrated.

## Development

```bash
npm ci
npm run build
npm run typecheck
npm run lint
npm run check:skills
npm test
npm run check:public
```

Canonical skills live in six categories; tests live in `tests/`. `check:public` inspects the actual npm distribution list for internal addresses, private packages, reporting modules and accidentally bundled tests. Run these checks before publishing, then verify installation of the published package independently.
