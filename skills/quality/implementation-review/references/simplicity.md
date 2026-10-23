# Review the Cost Across the Boundary

Apply only to the affected scope. Read the requirement, full changed path, real consumers, and current behavior evidence before recommending a different structure. Approved architecture and product decisions remain fixed inputs.

## Questions with checkable evidence

| Lens | Evidence to trace | What may justify a finding |
| --- | --- | --- |
| Coupled concerns | Follow a changed rule through policy, transport, storage, and time-dependent code. | One rule is repeated or a local rule change requires unrelated modules to coordinate. Show the concrete locations and distinct reasons they change. |
| Deep interface | List facts or ordered steps the actual caller needs to perform one business operation. | A new wrapper adds a hop without owning an obligation, or a supposedly smaller interface leaks validation/ordering back to callers. Name the obligation a better boundary would hide. |
| Deletability | Follow dependencies and tests that know implementation details. | A replacement requires unrelated consumers to understand or retain the old model. Identify the leaked assumption and the behavior-preserving seam; no speculative rewrite request. |
| Authority | Trace a command to the owner of its invariant and trace identities/facts from their actual producers to consumers. | A projection or historical fact is granted current authority, similarly named values from different domains are substituted, or multiple owners can make conflicting decisions. Same-valued fixtures do not establish a valid mapping; state the input/change that exposes the conflict. |
| Effect boundary | Trace validation, durable writes, commit, external payloads, and retries in execution order. | A failure produces an impossible mix of state and effects, an external payload exposes data outside its receiving contract, or a retry repeats an effect without required idempotency. Check existing transaction/proxy/caller protection first. |
| Lifecycle | Trace the next legal action after failure, duplicate delivery, cancellation, or supported state restoration. | Duplicate flags can disagree, a transient computation becomes unnecessary durable state, or restored data bypasses current validity rules. Show a reachable state sequence. |

Use these as alternative diagnostic lenses, not six mandatory report sections. Pure parsing does not need a state machine; a local edit does not need bounded-context analysis. An existing framework or storage convention may already own the obligation under review.

## Evaluate the proposed simplification

Compare the complete affected path, including its callers. Count only concrete obligations or concepts, with their source locations: policy owners, ordering obligations, independently mutable state, and dependencies that must change together. Lines, methods, and files can support the description but cannot determine the verdict.

An acceptable finding explains what disappears and what protects the behavior afterwards. Keep a necessary boundary even if removing it shortens the diff. Similar code in independent domains may correctly remain separate. Additional internal code can be justified when it makes consumers simpler or rules impossible to misuse.

For a consequential replacement, inspect any alternatives considered and whether the chosen interface genuinely reduces caller knowledge or makes the implementation replaceable. Absence of a two-option document is not a defect; do not demand speculative architecture work during review.

## Grade the consequence

- A local simplification or readability improvement with no demonstrated contract risk is Minor.
- A blocking issue must identify the violated requirement or invariant, reachable sequence, relevant protection that fails, and narrow repair. Extra hops or a longer function alone are insufficient.
- When a maintainability claim cannot establish concrete reading/change burden, omit it. Do not invent a runtime incident to make a preference sound serious.

Keep the report inside the main skill's existing quality axis. Cite any useful behavior evidence and remaining uncertainty. After a repair, the public behavior checks must still pass; removing or weakening tests to support a smaller implementation invalidates that evidence.

Adapted from [uncomplect](https://github.com/joelhooks/skills/blob/main/skills/uncomplect/SKILL.md) and its [source map](https://github.com/joelhooks/skills/blob/main/skills/uncomplect/references/source-map.md): separation of concerns, deep modules, replaceability, domain authority, effect boundaries, and essential lifecycle.
