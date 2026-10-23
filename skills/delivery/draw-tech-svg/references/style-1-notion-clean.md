# Style 1 — Notion Clean（默认）

Minimal, documentation-first. Inspired by Notion / Linear docs diagrams, recolored with the skill's unified brand-blue theme.
气质：安静、留白充足、信息密度低，品牌蓝 `#1d63ff` 是画面上唯一强势的颜色。
与其他三风格的差异：比 Style 3 (Cloud Fabric) 更素（白底、无网格、无边界徽章）；与 Style 2 (Dark Terminal) 互为明暗对照；比 Style 4 (Hand Sketch) 更工整（直线正交，零抖动）。

## Contents

- Color Tokens
- Typography
- Design Principles
- Node Templates
- Arrow System
- Container & Background
- Full style block
- SVG Template and ViewBox
- Signature checklist

## Color Tokens

全部取自主题 token（品牌蓝种子色 + Ant Design 算法派生梯度）。

| Token | Value | Usage |
|---|---|---|
| Canvas | `#ffffff` | 画布背景，固定纯白 |
| Panel fill | `#fafafa` | 实底面板、中性节点（比画布恰好深一档） |
| Border | `#d9d9d9` | 节点描边 |
| Border secondary | `#f0f0f0` | 面板描边、分隔线 |
| Text primary | `rgba(26,29,36,0.88)` | 标题、节点文字（base `#1a1d24`） |
| Text secondary | `rgba(26,29,36,0.65)` | 副标题、箭头标签 |
| Text tertiary | `rgba(26,29,36,0.45)` | 大写类型标签、禁用文字 |
| Brand | `#1d63ff` | 唯一强调色，只以线与字出现：主流程箭头、start 节点的描边与文字。节点填充一律用浅色 |
| Brand bg / border | `#e8f3ff` / `#6ea5ff` | ai_llm 节点组 |
| Success bg / border | `#f6ffed` / `#b7eb8f` | end 节点组（描边用色，不做整底强调） |
| Warning bg / border | `#fffae6` / `#ffde85` | warning 节点组 |
| Error bg / border | `#fff2f0` / `#ffc8c2` | error 节点组 |
| Info bg / border | `#f0f7ff` / `#a3c9ff` | secondary 节点组 |
| Purple bg / border | `#ede6ff` / `#c9b8e8` | tertiary 节点组（站点 quality 色系） |

## Typography

```
font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue",
             Arial, "PingFang SC", "Microsoft YaHei", sans-serif
font-family (code): "SF Mono", "JetBrains Mono", Menlo, Consolas,
             "PingFang SC", monospace
Title 24px / 600        Section 15px / 600
Node label 16px / 500   Caption & arrow label 13px / 400
Type label 12px / 500, UPPERCASE, letter-spacing 0.08em
```

**Rule**: 标题放左上角（x=48, y=48），使用克制的 24px 文档标题；节点名称保持 16px，确保缩放到常见文档宽度后仍可读。

## Design Principles

- **Geometric shapes only** — 一切组件用 rect / circle / diamond 表达，图形本身保持素净。
- **Generous whitespace** — 容器与节点间距遵守 `geometry-contract.md`，留白承担分组职责。
- **One dominant arrow color** — 主流程箭头统一品牌蓝 `#1d63ff`，其余连线色保持低饱和灰调。
- **Light fills, colored lines** — 节点填充一律浅色（白/浅灰/淡色底），强调全部交给描边与文字色；参考 Notion 图里的强调六边形：白底 + 蓝描边。
- **Type labels in ALL CAPS** — 节点类型用 12px 大写灰色标签（如 `DATABASE`），放在节点名上方或框内。
- **Flat only** — 纯平面填充与描边构成全部层次，立体感来自留白与对比。

## Node Templates（12 语义角色）

共享属性：`rx="8"`（主题圆角 token）、`stroke-width="1.5"`；仅 fill/stroke/文字色随角色变。

| Role | Fill | Stroke | Text | Shape |
|---|---|---|---|---|
| primary | #fafafa | #d9d9d9 | rgba(26,29,36,0.88) | rect |
| secondary | #f0f7ff | #a3c9ff | rgba(26,29,36,0.88) | rect |
| tertiary | #ede6ff | #c9b8e8 | rgba(26,29,36,0.88) | rect |
| start | #ffffff | #1d63ff | #1d63ff（`.st` class） | pill (rx=24) |
| end | #f6ffed | #b7eb8f | rgba(26,29,36,0.88) | rect |
| warning | #fffae6 | #ffde85 | rgba(26,29,36,0.88) | rect |
| decision | #fffae6 | #ffce5c | rgba(26,29,36,0.88) | diamond |
| ai_llm | #e8f3ff | #6ea5ff | rgba(26,29,36,0.88) | rect |
| inactive | #fafafa | #f0f0f0 | rgba(26,29,36,0.45) | rect |
| error | #fff2f0 | #ffc8c2 | rgba(26,29,36,0.88) | rect |
| pill_label | #ffffff | #d9d9d9 | rgba(26,29,36,0.65) | pill (rx=12, 小尺寸) |
| code_block | #f5f5f5 | #e2e5e9 | rgba(26,29,36,0.65) | rect (rx=6, mono 字体) |

```xml
<!-- Standard rect node -->
<g>
  <rect x="100" y="150" width="160" height="48" rx="8"
        fill="#fafafa" stroke="#d9d9d9" stroke-width="1.5"/>
  <text x="180" y="174" class="nm" text-anchor="middle" dominant-baseline="central">节点名称</text>
</g>

<!-- Start pill：白底 + 品牌蓝描边 + 品牌蓝文字，强调靠线与字 -->
<g>
  <rect x="100" y="150" width="140" height="48" rx="24"
        fill="#ffffff" stroke="#1d63ff" stroke-width="1.5"/>
  <text x="170" y="174" class="st" text-anchor="middle" dominant-baseline="central">用户输入</text>
</g>

<!-- Decision diamond -->
<g transform="translate(250, 300)">
  <rect x="-52" y="-36" width="104" height="72" rx="4" transform="rotate(45)"
        fill="#fffae6" stroke="#ffce5c" stroke-width="1.5"/>
  <text x="0" y="0" class="sm" fill="rgba(26,29,36,0.88)" text-anchor="middle" dominant-baseline="central">是否通过?</text>
</g>
```

## Arrow System

6 个 marker id 跨风格恒定（见 `color-semantics.md`）。本风格箭头头部用紧凑实心三角（Notion 式），线宽 1.5。

| Connector | Color | Width | Dash |
|---|---|---|---|
| Primary flow | #1d63ff | 1.5 | none |
| Optional flow | #9498a0 | 1.25 | 4 3 |
| Feedback loop | #5b3a9b | 1.5 | none |
| Human override | #f59e0b | 1.5 | 4 3 |
| Context link | #52c41a | 1.5 | none |
| Error path | #ef4444 | 1.5 | none |

```xml
<defs>
  <marker id="arrow-primary" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#1d63ff"/>
  </marker>
  <marker id="arrow-optional" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#9498a0"/>
  </marker>
  <marker id="arrow-feedback" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#5b3a9b"/>
  </marker>
  <marker id="arrow-human" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#f59e0b"/>
  </marker>
  <marker id="arrow-context" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#52c41a"/>
  </marker>
  <marker id="arrow-error" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#ef4444"/>
  </marker>
</defs>

<path d="M 260 174 L 340 174" fill="none"
      stroke="#1d63ff" stroke-width="1.5" marker-end="url(#arrow-primary)"/>
<text x="300" y="164" class="al" text-anchor="middle">调用</text>
```

## Container & Background

```xml
<!-- Canvas：纯白背景，无外框 -->
<rect width="100%" height="100%" fill="#ffffff"/>

<!-- Title：左上角 -->
<text x="48" y="48" class="ttl">图表标题</text>

<!-- 实底面板（子系统分组） -->
<g>
  <rect x="80" y="120" width="420" height="260" rx="8"
        fill="#fafafa" stroke="#f0f0f0" stroke-width="1"/>
  <text x="100" y="146" class="tag">SUBSYSTEM</text>
</g>

<!-- 虚线软分组 -->
<g>
  <rect x="80" y="120" width="420" height="260" rx="8"
        fill="none" stroke="#d9d9d9" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="100" y="146" class="tag">OPTIONAL GROUP</text>
</g>
```

## Full `<style>` Block

放在 `<svg>` 内第一个元素位置，之后所有 `<text>` 只写 class：

```xml
<style>
  text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif; }
  .ttl { font-size: 24px; font-weight: 600; fill: rgba(26,29,36,0.88); }
  .sub { font-size: 15px; font-weight: 600; fill: rgba(26,29,36,0.65); }
  .nm  { font-size: 16px; font-weight: 500; fill: rgba(26,29,36,0.88); }
  .sm  { font-size: 13px; fill: rgba(26,29,36,0.65); }
  .tag { font-size: 12px; font-weight: 500; fill: rgba(26,29,36,0.45); letter-spacing: 0.08em; }
  .al  { font-size: 13px; fill: rgba(26,29,36,0.65); }
  .st  { font-size: 16px; font-weight: 600; fill: #1d63ff; }
  .fn  { font-family: "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace; font-size: 13px; fill: rgba(26,29,36,0.65); }
</style>
```

文字颜色一律由 class 承担：普通节点文字用 `.nm`，品牌蓝强调文字（start 节点）用 `.st`。CSS class 规则的优先级高于 `fill` 展示属性，`class` 与 `fill` 属性写在同一个 `<text>` 上时以 class 为准 —— 需要特殊颜色就定义/使用专用 class。

## SVG Template

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 560" width="960" height="560">
  <style><!-- Full style block 见上 --></style>
  <defs><!-- 6 个 arrow marker 见上 --></defs>
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="48" y="48" class="ttl">图表标题</text>
  <!-- 容器（先画，垫底） -->
  <!-- 连线（画在节点之下、容器之上，见 SKILL.md 渲染顺序） -->
  <!-- 节点 -->
  <!-- 图例（连线类型 ≥2 种时必须有） -->
</svg>
```

### ViewBox Recommendations

| Diagram | ViewBox |
|---|---|
| 简单流程（3-6 节点） | 0 0 960 560 |
| 中型（7-12 节点） | 0 0 1200 720 |
| 复杂 / 分组架构（13+ 节点） | 0 0 1400 900 |

## Prompt cues

- 中文：默认风格，用户不提风格时一律用它；也响应 `简洁风`、`文档风`、`Notion 风`、`白底`
- English: `clean`, `minimal`, `notion style`, `doc style`
- Copyable cue: `用 Style 1 Notion Clean：纯白画布、品牌蓝主流程箭头、start 白底蓝描边、大写灰色类型标签、全平面。`

## Signature checklist

- 纯白画布 + 大量留白，画面由间距而非框线组织
- 品牌蓝 `#1d63ff` 只以线与字出现（主流程箭头、start 描边与文字），一眼锁定主路径
- 11px 大写灰色类型标签（DATABASE / SERVICE …）
- 全平面：填充与描边构成全部层次

## Comparable Styles

| Style | 画布 | 主强调色 | 字体 | 气质 |
|---|---|---|---|---|
| **1 Notion Clean** | `#ffffff` 纯白 | 品牌蓝 `#1d63ff` | 系统 sans | 文档、安静 |
| 2 Dark Terminal | `#111520` 深灰蓝 | 品牌蓝亮档 `#4586ff` | 等宽 | 极客、GitHub |
| 3 Cloud Fabric | `#f0f7ff` 云蓝 | 品牌蓝 `#1d63ff` | 系统 sans | 部署拓扑、正式 |
| 4 Hand Sketch | `#fffdf7` 纸白 | 墨色 + 四色马克笔 | 手写体 | 白板、轻松 |

**When to choose Style 1**: 默认选它 —— 语雀/Notion/Confluence 文档配图、README、评审材料，一切没有明确风格诉求的场景。
