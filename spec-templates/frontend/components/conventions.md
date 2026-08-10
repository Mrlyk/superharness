# Component Conventions

Follow the nearest established feature before creating a new directory pattern.
A typical page may contain:

```text
pages/<feature>/
  index.tsx              # route/bootstrap and Provider
  containers/            # store-connected feature composition
  components/            # page-owned presentation components
  store/                 # page store assembly and platform overrides
  api/                   # typed feature endpoints
  types.ts               # page-local types when they are not shared
```

Shared domain models, interfaces, utilities, and components belong in the
repository's existing shared directories, not inside an arbitrary page.

## Composition Rules

- Use `PascalCase` for React components and their directories when that matches
  neighboring code; use `camelCase` for hooks and functions.
- Type public props and callbacks. Reuse domain/API types instead of redefining
  nearly identical shapes in the view.
- Keep route/bootstrap files small. Move store wiring to containers and repeated
  visual/data-item structures to focused components.
- Prefer composition over a component with many mode booleans.
- Keep requests, navigation decisions, analytics policy, and tenant branching out
  of leaf presentation components.
- Keep transient state such as an open flag or input draft local. Promote it only
  when multiple components or lifecycle effects need it.
- Render explicit loading, empty, error, and success states where the feature can
  reach them.
- Use the existing i18n API for user-visible text. Do not introduce hard-coded
  copy when the surrounding feature is internationalized.

## Component Boundaries

Extract a component when it has an independent interaction contract, repeats,
has meaningful conditional rendering, or can be tested through typed props.
Avoid extraction that merely moves a few static tags to another file.

When mobile and PC share behavior but not presentation, share models, data
adapters, and types while keeping separate platform views.

## Imports

- Use aliases only when configured in TypeScript and the bundler.
- Follow the repository's import ordering and lint rules.
- Import shared library primitives through the supported entry point or existing wrapper;
  see `library-reuse.md`.
- Avoid new circular dependencies from shared code back into page or platform
  entry directories.
