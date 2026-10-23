# Project Library Reuse

Reuse an existing, maintained capability before creating a local replacement.
Use this order:

1. An existing project component or wrapper with the required behavior.
2. A supported component from the installed design system.
3. A platform, request, navigation, storage, date, environment, or monitoring
   capability from the existing request/platform adapter.
4. A small local composition or adapter around those primitives.
5. A new foundational component only when the earlier options are proven
   insufficient.

## Discover Before Importing

- Read `package.json` and the lockfile for installed packages and pinned versions.
- Search current imports and nearby usage for the exact capability and prop
  conventions.
- Check the installed package's types or project documentation before assuming
  an export exists.
- Prefer public package exports. Preserve a proven deep import only when the
  repository's build configuration and existing code intentionally require it.
- Do not upgrade a shared package, add another design system, or duplicate a
  utility library as part of an unrelated feature.

## Library Responsibilities

| Package | Prefer it for | Keep out of it |
|---|---|---|
| Mobile design system | Mobile/H5 primitives, feedback, overlays, form controls | PC-only layout and business state |
| Desktop design system | PC navigation, dialogs, loading, enterprise form patterns | Mobile interaction patterns |
| the existing request/platform adapter | Request, URL/navigation, environment, storage, monitoring, date helpers | Feature UI and page-owned business state |
| State library | Domain models, page stores, providers, model hooks | Ephemeral leaf-component UI state |

## Adapters and Wrappers

Create a local wrapper when the project must consistently inject tenant
configuration, analytics, internationalized copy, styling, or platform behavior.
Callers should depend on that wrapper rather than repeat configuration.

Keep wrappers narrow:

- expose only the props the product needs;
- preserve accessibility and loading/error behavior from the base component;
- avoid copying library source or styling internals;
- add a focused test for project-specific behavior;
- document why the wrapper exists when the reason is not obvious.

## Reuse Checklist

- [ ] Search local components and all Project package imports first.
- [ ] Confirm the chosen export exists in the installed version.
- [ ] Match the current platform and established wrapper.
- [ ] Explain any new dependency or foundational component in the change.

