# State Management

Use the state solution already installed by the repository (e.g. Redux Toolkit,
Zustand, MobX, icestore, or React context) instead of introducing a new one.

## State Placement

- Keep short-lived, component-only interaction state in React state.
- Put page state shared by containers in the page store.
- Put reusable business state and effects in a domain model.
- Put URL, server, and preload data behind the current adapters instead of
  mirroring every value into global state.
- Do not add a second store library to a page that already uses one.

## Store Pattern

1. Define a domain model with typed state, pure reducers, and effects for
   business workflows, using the store library's model/slice primitive.
2. Assemble only the models required by the page into the page store.
3. Mount the store `Provider` (when the library uses one) at the page boundary.
4. Read a focused slice through the selector or hook API used by the repository.
5. Trigger named effects from containers or interaction handlers.

Avoid reaching into another model's internal state shape from presentation code.
Platform overrides belong in page-store assembly or an adapter, not in the shared
domain model.

## Reducers and Effects

- Reducers are synchronous and deterministic.
- Effects coordinate request adapters, domain decisions, and reducers.
- Loading and errors must always settle, including rejected requests.
- Prevent stale responses or duplicate submissions where concurrent actions are
  possible.
- Keep request/response types at the API boundary and normalize data before the
  view consumes it.
- Use the project's established feedback wrapper for toast/dialog behavior so
  tenant and platform configuration is preserved.

## State Checklist

- [ ] State lives at the narrowest useful scope.
- [ ] The page store contains only required models.
- [ ] Reducers are pure and effects cover failure paths.
- [ ] Cross-model and platform dependencies are explicit.
- [ ] No second state-management framework was introduced.
