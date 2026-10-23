---
name: show-me-the-code
description: Help the user understand the current topic visually with concise
  diagrams, code-shape sketches, and focused HTML artifacts. Use when the user
  wants to see what a PR, diff, branch, or commit does, e.g. "show me what
  changed", "这个改动做了什么", "画一下这个 PR 的改动", "看看这个改动".
activation:
  policy: agent-auto
  reason_codes:
    - change-explanation
side_effects:
  - filesystem-write
task:
  materialize: none
requires: []
---

Help the user understand the current topic of conversation visually. Skip the preamble and keep prose brief. Pick the smallest view that makes the key point clear.

- Show logic or an algorithm as pseudocode:

```text
on(save)
  if content is unchanged
    return cached result
  write new content
  return fresh result
```

- Show runtime control flow as a call tree:

```text
submitForm
  createSession
    persistPrompt
    launchAgent
  navigateToSession
```

- Show UI structure as a component tree, including state and module boundaries that matter:

```tsx
<SessionPage> (apps/example/src/routes/session.tsx)
  useSessionEvents()
  <SessionToolbar>
    <RunSkillButton> (packages/ui)
```

- Show file responsibility or a broad refactor as a shallow file tree:

```text
src/
├── commands/       # parses user actions
├── sessions/       # owns session state
└── transport/      # sends API requests
```

- Show component interaction, control flow, or data flow with Mermaid:

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Daemon
    User->>UI: choose command
    UI->>Daemon: send expanded prompt
    Daemon-->>UI: stream result
```

- Use `diff` when the point is what changes and the surrounding shape already exists. Match the diff shape to the topic.

For a component change:

```diff
 <SessionPage>
   useSessionEvents()
   <SessionToolbar>
+    <RunSkillButton />
   <SessionTimeline>
+    <SkillResultCard />
```

For a file-layout change:

```diff
 src/
 ├── commands/
+│   └── show-me.ts       # expands the slash command
 ├── sessions/
-└── transport.ts
+└── transport/
+    ├── client.ts
+    └── stream.ts
```

For a call-tree or call-stack change:

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
     launchAgent
-  navigateToSession
+  navigateToSession
+    subscribeToEvents
```

For a state or control-flow change:

```diff
 on(save)
-  write content
+  if content is unchanged
+    return cached result
+  write new content
+  invalidate cache
```

- Show the whole block when most of it is new, when omitted context would hide ownership or order, or when the user needs a copyable target shape:

```ts
function expandSkill(command: string): string {
  const skillName = command.slice(1)
  return `use the ${skillName} skill`
}
```

- For a visual UI, layout, state comparison, or concept too dense for Mermaid, write one focused HTML file — a diagram, an infographic, or a short slide deck, whichever fits the point. Match the product's colors, type, spacing, and components; use real labels and data; support desktop and mobile. Save it as `show-me-{description}.html` and open it for the user with `open <path>`.

## Guidance

Place each visual next to the short text it supports. Keep only the calls, files, props, states, and boundaries needed to answer the user's current question or the options to resolve the current discussion point.

You may use one of these, you may use several, it is unlikely you will use all of them. Use your judgement and don't overwhelm the user.

## Embedded developer handoff

When called by `superharness:to-coder`, receive the settled intent, exact Git scope (including working-tree changes when selected), changed files, and its report template. Explain every substantive change with **why it changed → before/after behavior → relevant files**. Group mechanical edits under their shared intent. Separate code-observed behavior from intent inferred without a requirement source.

Return the smallest sufficient visual fragments for the caller's “改动意图” section: diff-shaped pseudocode, shallow trees, compact comparisons, or diagrams. Reuse the caller's typography and colors. Embed in its single HTML report; the caller owns the output path and opening it. Do not create an additional HTML document, duplicate its metrics/risks/self-tests, or require a diagram for every file. Native HTML/CSS or code-shaped blocks work offline; use Mermaid only when the caller can render it reliably.
