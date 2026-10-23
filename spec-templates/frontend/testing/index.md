# Testing Conventions

## Pre-Dev Checklist

- [ ] Read `package.json` scripts and existing Jest/Vitest configuration
- [ ] Inspect tests for the nearest model, request adapter, and component
- [ ] Use the repository's package manager and pinned dependency versions

## Test Strategy

- Test pure transforms, validators, and reducers with focused unit tests.
- Test domain model effects through the page store when behavior depends on
  `createStore`, `rootState`, or `rootDispatch`.
- Mock the project request boundary, navigation/monitoring adapters, and Project
  feedback wrappers—not internal implementation details.
- Test components through visible states and user interactions with the testing
  library already configured by the project.
- Cover the failure path and retry/settling behavior for critical requests.
- Add an integration test for a key flow when store, container, and platform
  adapter behavior meet at one seam.
- Use snapshots only as a supplement for stable output, not as the primary
  behavioral assertion.

## Quality Check

- [ ] The changed behavior has a test that failed before the implementation
- [ ] Core model and request branches are covered
- [ ] Key loading, empty, error, and success states are exercised
- [ ] Tests use deterministic fixtures and do not depend on live services
- [ ] Project lint, typecheck, test, and build scripts pass as applicable
