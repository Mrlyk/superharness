# Repository Guidelines

> .claude、.agents 是配置目录，不要手动修改里面的任何内容。用户会通过 cli 命令（`superharness skills add` / `superharness update`）来更新这些目录的内容

## Project Structure

```
src/
  commands/     # CLI commands: skills, update, task, e2e, trace
  hooks/        # Session-start, pre-tool-use, subagent-stop, user-prompt-submit
  platforms/    # Platform installers: claude-code, codex, cursor, qoder
  utils/        # Shared utilities: fs, hooks, log, meta, registry, skill-refs
  index.ts      # CLI entrypoint (commander)
tests/unit/     # Vitest specs mirroring src/ structure
tests/e2e/      # Built CLI lifecycle tests running install/update/migrate in temp projects
skills/         # Canonical skill source; installers flatten every distributed category
  core/         # Superharness session guidance and project setup
  requirements/ # Requirement discovery and PRD synthesis
  implement/    # Planning, implementation, verification, and completion
  quality/      # Debugging, E2E generation, QA, verification, and fixes
  delivery/     # Developer and tester handoff artifacts
  productivity/ # Cross-phase productivity tools
  in-progress/  # Repository-only skills excluded from distribution
scripts/        # Repository validation scripts, including check-skills
agents/         # Agent prompt templates (check, implement, debug, research)
hooks/          # Hook manifest (hooks.json)
templates/      # Handlebars templates rendered during superharness init
spec-templates/ # Project spec scaffolding
```

## Build, Test, and Development

| Command | Description |
|---|---|
| `npm run build` | Compile via tsup to `dist/` (ESM, Node 20 target) |
| `npm run dev` | Watch mode build for local development |
| `npm run link:local` | Build, npm link, and verify `superharness --version` |
| `npm test` | Run all Vitest specs |
| `npm run test:watch` | Vitest in watch mode |
| `npm run typecheck` | `tsc --noEmit` type check |
| `npm run lint` | Biome check (format + lint) |
| `npm run lint:fix` | Biome auto-fix |
| `npm run check:skills` | Validate skill categories, names, and source layout |

Requires Node >= 20.

## Coding Style

- **Formatter:** Biome with tab indentation (`biome.json`).
- **Linter:** Biome recommended rules, including `noNonNullAssertion` and `noUnusedTemplateLiteral`.
- **Imports:** Auto-organized (`organizeImports.enabled`).
- **Naming:** `camelCase` for functions/variables, `PascalCase` for types/interfaces, `kebab-case` for file names.
- Run `npm run lint:fix` before committing; CI will fail on lint errors.
- `simple-git-hooks` runs `npm run check:skills` before every commit.

## Testing

- **Framework:** Vitest with global APIs (`describe`, `it`, `expect`).
- **Location:** `tests/unit/**/*.test.ts` for source-level coverage; `tests/e2e/**/*.test.ts` for built CLI lifecycle coverage.
- **Skill tests:** Keep skill script tests in `tests/skills/`; do not distribute tests inside `skills/`.
- **Running:** `npm test` for the full unit + E2E run, `npx vitest run tests/e2e` for CLI E2E only, and `npm run test:watch` during development.

## Commit Conventions

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(scope): add new feature
fix(scope): fix a bug
docs(scope): documentation only
chore(scope): tooling, config, version bumps
refactor(scope): code restructuring, no behavior change
test(scope): add or fix tests
```

Scope examples: `e2e`, `skills`, `workflow`, `qoder`, `init`, `qa`.
Mix Chinese and English as needed for clarity.

## Pull Requests

- Branch from `main` or the active feature branch.
- Squash-merge preferred; one logical change per PR.
- Ensure `npm test`, `npm run typecheck`, and `npm run lint` pass.

## Architecture Notes

- **Skills as data:** canonical skills use `skills/<category>/<skill>/`; installers discover the six distributed categories and flatten skill names for every platform.
- **Platform installers:** `src/platforms/` each implement `setup()` + `update()` following the `shared.ts` contract.
- **Hook injection:** `src/hooks/` scripts are built as separate ESM bundles; platform installers wire them into the target tool's config.
- **Templates:** `templates/*.hbs` are rendered with simple string replacement (not full Handlebars) during legacy project migration.
