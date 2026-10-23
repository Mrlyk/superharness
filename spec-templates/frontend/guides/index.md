# Frontend Guides

This specification is an adaptive Project frontend baseline. Current repository
code, `AGENTS.md`/`CLAUDE.md`, package versions, and established feature patterns
take precedence over examples in this template.

## Pre-Dev Checklist

- [ ] Read [`../architecture/index.md`](../architecture/index.md) and map the actual repository boundaries
- [ ] Read [`../components/index.md`](../components/index.md) for component conventions
- [ ] Read [`../styling/index.md`](../styling/index.md) for styling rules
- [ ] Read [`../testing/index.md`](../testing/index.md) for testing requirements
- [ ] Inspect `package.json`, lockfile, aliases, scripts, and a neighboring feature
- [ ] Inventory existing local components and shared library capabilities
- [ ] Identify request, i18n, analytics, tenant, SSR, and platform adapters

## Implementation Order

1. Reuse or extend shared types and request adapters.
2. Implement domain behavior in the existing model/store system.
3. Compose existing Project and project components in the correct platform view.
4. Add the smallest necessary local adapter or presentation component.
5. Verify behavior with repository-native tests and commands.

## Quality Check

- [ ] Architecture and dependency direction follow the current repository
- [ ] Existing Project libraries and local wrappers are reused where suitable
- [ ] Components follow typing, state, responsive, and accessibility conventions
- [ ] Critical user interactions and failure paths are tested
- [ ] No duplicate framework, component library, or request client was added
- [ ] Repository lint, typecheck, test, and build checks pass as applicable
