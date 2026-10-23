# State Management

Use the state solution already installed by the repository. In Project projects this
is commonly the project's installed state library.

## State Placement

- Keep short-lived, component-only interaction state in React state.
- Put page state shared by containers in the page store.
- Put reusable business state and effects in a domain model.
- Put URL, server, and preload data behind the current adapters instead of
  mirroring every value into global state.
- Do not add Redux, MobX, Zustand, or another store to a page that already uses
  icestore.

## Icestore Pattern

1. Define a domain model with `createModel`, typed state, pure reducers, and
   effects for business workflows.
2. Assemble only the models required by the page with `createStore`.
3. Mount the store `Provider` at the page boundary.
4. Read a focused slice through the store's `useModel`, `useModelState`, or
   `useSelector` API used by the repository.
5. Trigger named effects from containers or interaction handlers.

Use `rootState` and `rootDispatch` for intentional cross-model collaboration.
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
