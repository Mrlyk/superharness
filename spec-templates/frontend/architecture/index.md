# Project Frontend Architecture

This template targets the current project style frontends. Treat the current repository
as the source of truth: inspect `package.json`, the lockfile, TypeScript aliases,
build configuration, and neighboring pages before choosing a structure or API.
Do not introduce the layout below when the repository already uses a different
working convention.

## Repository Shape

Many Project repositories use some or all of this shape:

```text
app-mobile/              # H5/mobile entry, pages, containers, mobile adapters
app-pc/                  # PC entry, pages, layouts, PC adapters
models/                  # reusable domain models shared by entry applications
interface/ or types/     # shared request, response, and domain types
mods/                    # request, tenant, navigation, monitoring, and adapters
src/                     # single-application repositories may keep all layers here
```

Before implementation, identify which of these directories and aliases actually
exist. Reuse aliases such as `@/`, `@models/`, `@interface/`, and `@mods/` only
when they are defined by the current project.

## Dependency Direction

Use this dependency flow unless existing code establishes a stricter one:

```text
page/route
  -> container or feature component
    -> shared/local presentation component
  -> page store
    -> domain model
      -> API/request adapter
        -> project request adapter
```

- Pages compose routing, providers, loading, and error boundaries.
- Containers connect store state and effects to presentation components.
- Presentation components receive typed props and callbacks; they do not issue
  business requests.
- Domain models own reusable business state and effects.
- Request and platform differences stay behind adapters in `mods/`, `utils/`,
  `api/`, or the repository's established equivalent.
- Shared code must not import an application entry such as `app-mobile/` or
  `app-pc/`. When legacy code does, avoid expanding that coupling.

## Mobile, PC, and Tenant Boundaries

- Share domain models, API types, validation, formatting, and pure utilities.
- Keep navigation shells, overlays, interaction density, and platform bridges in
  the corresponding mobile or PC entry.
- Prefer Mobile design system for supported H5 primitives and Desktop design system for
  supported PC primitives.
- Put SaaS/local-deployment, host-app, and tenant differences behind a strategy
  or adapter. Do not fork whole pages for a request header or navigation detail.
- Preserve the repository's SSR/client boundary. Browser globals must run only
  in client-safe code paths.

## Request Boundary

Use the repository's existing request gateway, normally built on
the existing request/platform adapter request functions. That gateway may already handle protocol routing, authentication, tenant headers, response transforms,
preloading, environment detection, logging, and error normalization.

Do not call `fetch`, add another HTTP client, or invoke the existing request/platform adapter directly
from view components when a project wrapper exists. Add or extend a typed
feature API module and keep environment mapping centralized.

## Architecture Checklist

- [ ] Inspect `package.json`, lockfile, aliases, build scripts, and nearby pages.
- [ ] Identify mobile, PC, shared-domain, request, and tenant boundaries.
- [ ] Reuse the current request gateway and platform adapters.
- [ ] Keep new dependencies flowing inward toward shared domain code.
- [ ] Avoid copying a feature merely to handle a platform or tenant variant.

