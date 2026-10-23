# Color Semantics — 跨风格语义契约

**This file defines meaning; style files define appearance.**
所有风格共享本文件的语义体系。风格文件（`style-N-*.md`）只负责把这里的角色名映射成具体色值与样式，不得增删角色、改变含义或反转箭头方向语义。

## Contents

- Frozen Contract
- Semantic Interpretation
- Connector Semantics
- Semantic Mapping Rules
- Universal Relative Rules
- Text Hierarchy Roles
- Fallback Rules

## Frozen Contract（跨风格恒定，禁止改动）

以下三组枚举在所有风格、所有图中保持一致。DiagramSpec、pattern-library、connector-routing 只引用这些名字，从不引用具体色值。

**1. 语义角色（12 个）**

`primary` / `secondary` / `tertiary` / `start` / `end` / `warning` / `decision` / `ai_llm` / `inactive` / `error` / `pill_label` / `code_block`

**2. 箭头 marker id（6 个）**

`arrow-primary` / `arrow-optional` / `arrow-feedback` / `arrow-human` / `arrow-context` / `arrow-error`

**3. 节点造型（3 种）**

`rect` / `pill` / `diamond`（diamond 仅用于 decision）

## Semantic Interpretation（角色词典）

- **primary（Primary/Neutral）**: default blocks, generic system components, standard containers
- **secondary（Secondary/Context）**: files, skills, tools, docs, retrieved context, storage-like resources
- **tertiary（Tertiary/Control）**: routers, memory, evaluators, aggregators, orchestration, policy layers
- **start（Start/Trigger）**: user input, prompt input, external trigger, human intervention
- **end（End/Success）**: verified result, completed output, accepted answer, successful state
- **warning（Warning/Reset）**: retry, reset, re-entry, interrupt, caution, manual steering
- **decision（Decision）**: branch points, filters, approval logic, yes/no gates
- **ai_llm（AI/LLM）**: model calls, agent workers, active execution stages, reasoning stages
- **inactive（Inactive/Disabled）**: optional items, de-emphasized elements, unavailable or future elements
- **error（Error）**: failures, blocked execution, invalid state, rejected result, deny path
- **pill_label**: small categorical tags, compact component labels
- **code_block（Evidence）**: code snippets, JSON/data examples, terminal output, file trees

## Connector Semantics（方向与含义恒定，颜色随风格）

| Connector Type | Marker | Dash | Use For |
|---|---|---|---|
| Primary flow | #arrow-primary | none | Main process path |
| Optional flow | #arrow-optional | dashed | Optional / inferred path |
| Feedback loop | #arrow-feedback | none | Retry / iterative loop |
| Human override | #arrow-human | dashed | Human interrupt / steering |
| Context link | #arrow-context | none | Context injection / supporting flow |
| Error path | #arrow-error | none | Failure / blocked path |

- Dashed lines indicate optionality, inferred paths, soft grouping, or human-overridable behavior — in every style.
- Main flow must be visually obvious within 3 seconds — in every style.

## Semantic Mapping Rules（用户意图 → 角色）

Use this mapping when converting user intent into styled nodes.

- Use **ai_llm** for model calls, agent workers, reasoning stages, execution stages.
- Use **secondary** for files, documents, tools, skills, retrieved context, and system resources.
- Use **tertiary** for routers, memory, evaluators, aggregators, controllers, and orchestration logic.
- Use **start** for prompts, users, interrupts, external systems, and manual input.
- Use **end** for verified outputs, final answers, completed jobs, and accepted results.
- Use **warning** for retry paths, resets, re-entry points, and caution states.
- Use **decision** only for branch points, gates, approvals, filters, and yes/no logic.
- Use **inactive** for placeholders, disabled features, optional future nodes.
- Use **error** for blocked execution, denied action, invalid state, failed validation.

## Universal Relative Rules（相对关系规则，跨风格成立）

亮色风格下默认成立；暗色风格若反转（浅描边配深填充），由该风格文件显式声明。

- Colors encode meaning, not decoration.
- Most of the canvas should remain neutral; accent colors stay sparse and semantic.
- Pair a stroke of higher contrast with a lower-contrast fill（亮色：描边比填充深；暗色风格自行声明反转）.
- Panel strokes slightly heavier than internal node strokes.
- Keep one rx family per diagram; avoid mixing very thick and very thin strokes.
- Evidence blocks（code_block）look quieter than primary diagram nodes, never visually dominant.
- Structural dividers stay neutral; main flows may inherit meaning from the source node.
- Typography and spacing carry more hierarchy than color; prefer short labels over wrapped text.
- Use `text-anchor="middle"` and `dominant-baseline="central"` for centered text in nodes.
- All styling is inline SVG attributes or an in-file `<style>` block; never external stylesheets.

## Text Hierarchy Roles（层级角色，色值见风格文件）

- **Title**: the single main headline only.
- **Subtitle**: section names, panel labels, major group headings.
- **Body/Detail**: node labels, arrow annotations, supporting explanation.
- **Muted/Support**: optional captions, low-priority labels.

## Fallback Rules

If semantic meaning is unclear:
1. default to **primary**
2. use **secondary** for passive information objects
3. use **ai_llm** for active computational steps
4. use **tertiary** for routing or memory-like logic
5. use **start** only when something truly initiates flow

If too many colors are present:
- collapse low-priority semantics into **primary**
- keep only the 2-3 most meaningful accent categories（单图语义 accent 上限 4 种）

If a diagram feels too busy:
- remove containers before removing spacing
- reduce connector count before reducing color
- demote secondary labels to muted text
