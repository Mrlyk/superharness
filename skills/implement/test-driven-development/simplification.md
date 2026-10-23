# Simplifying an Affected Boundary

Use this reference for changes spanning business decisions, persistence, external effects, lifecycle, or replacement. Start with the actual entry point, callers, relevant requirements, and existing evidence. Keep investigation within the affected path; no mandatory design document or framework migration.

## Find the coupling before changing the shape

Choose the lenses that explain a concrete problem. A short note beside the implementation plan is enough: what is coupled, what behavior must stay, and what the proposed change makes removable.

| Lens | Inspect | Implementation decision |
| --- | --- | --- |
| Independent concerns | A rule tied to a particular transport, storage shape, time source, or execution order. | Keep the rule's inputs and result explicit; isolate the dependency that changes for a different reason. A named local function may suffice. |
| Deep interface | Facts every caller must know, validations they repeat, and steps they must execute in the right order. | Place the invariant behind a small operation that owns those obligations. Adding a type or layer must remove caller knowledge, a special case, or a dependency. |
| Replaceability | Shared state, undocumented assumptions, and implementation details leaking through callers or tests. | Preserve the contract while replacing internals; keep callers on the same seam. Identify the old branch, flag, adapter, or module that becomes deletable. |
| Domain authority | Who decides and who merely reports; historical facts, current policy, and current permission conflated in one value. | Give each invariant one authoritative owner. Trace a value's meaning from its producer to each consumer; matching names or coincident values do not establish the same identity. Validate commands against the owning state and the contract's freshness boundary. |
| Effects and failure | Business decisions interleaved with database writes, remote calls, retries, or notifications. | Keep deterministic decisions inspectable and place effects at the existing boundary. State which commit establishes success and which later failure may affect it. Publish only fields allowed by the receiving contract, keeping internal data private. Retry only when failure type and idempotency allow it. |
| Essential lifecycle | Modes with different legal actions; duplicate flags; persisted or restored state treated as automatically valid. | Keep only states that change allowed actions. Distinguish durable facts from transient progress, validate restored state before acting, and give each transition/effect one owner. |

## Compare only when the boundary decision matters

For a consequential replacement or a choice that changes several callers, sketch two materially different interface shapes before committing to one. Compare the facts callers must supply, ordering they must know, failure semantics, affected dependencies, and what each option deletes. Do not build both alternatives or repeat this exercise for routine edits.

A useful replacement question is whether the implementation can be rebuilt from its contract and behavior tests without editing its consumers. If not, name the coupling that prevents it. A rewrite-time estimate is a diagnostic, never a service-size quota.

Prefer a few more explicit lines when they remove hidden state, surprising mutation, or distributed coordination. Do not merge domain decisions with different owners solely because their code currently looks alike. Do not split one invariant across thin forwarding classes to make each file smaller.

## Verify the boundary that moved

Keep the behavior expectations independent of the new structure and apply the main skill's test admission rule. Use existing public-entry E2E/integration checks for the risks actually touched:

- A moved decision still obeys its tenant, authority, and freshness contract at the real caller.
- Cross-boundary mappings preserve each value's producer-defined meaning. Use distinguishable fixture values for independent identities so accidental equality cannot make the check pass.
- Persistence and external effects have the required success/failure relationship, including rollback or post-commit failure when applicable.
- Repeated or concurrent delivery preserves the specified opportunity, result, and external effect semantics.
- If restoration changed, test persisted input from the supported earlier version and the next legal action.

Do not add every check above to every task. Use a real database or controlled external boundary when that interaction is the claim. Assertions about helper names, class counts, or source text do not prove a simpler design.

These lenses adapt [uncomplect](https://github.com/joelhooks/skills/blob/main/skills/uncomplect/SKILL.md) and its [source map](https://github.com/joelhooks/skills/blob/main/skills/uncomplect/references/source-map.md). Reuse the project's language, transaction facilities, and error model; a dedicated effect framework or state-machine library is optional.
