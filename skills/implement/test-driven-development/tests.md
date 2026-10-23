# Selecting a Test

Choose the smallest amount of verification that observes the requested result.

| Change | Useful verification |
| --- | --- |
| CLI discovers distributed skills | Run the CLI against a fixture directory and inspect its output. |
| Eligible invitations require a signed contract | Query the application with a test database; check actual eligible IDs and pagination total. |
| Independently consumed money-conversion package changes its protocol | When no application E2E covers that contract, test the package entry point using representative values from the supplier specification. |
| Implementation is already complete | Run existing checks, E2E/integration, or direct verification. Record gaps. |

## Boundary traps

- Importing an exported parser or service used only inside an application still tests an internal part.
- Reading Mapper XML to find `SIGNED` proves only that text exists. Execute the query and observe eligible records.
- Reflecting on an annotation or counting calls between internal classes pins implementation structure.
- Naming any of these tests `ContractTest` changes no boundary.

## Independent expectations

For a supplier-specified conversion, a known example such as `"12.30" → 1230` provides an independent expected value. Computing the expected result with the same parser or arithmetic as production does not.

Select cases for explicit contract risks. Do not expand a small requirement into exhaustive input permutations, duplicate it at every layer, or add assertions about harmless implementation choices. Inspect the generated tests themselves; test names and file counts alone cannot prove their value.
