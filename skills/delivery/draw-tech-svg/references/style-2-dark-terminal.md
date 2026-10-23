# Style 2 — Dark Terminal（暗色）

Neon-on-dark hacker aesthetic, recolored with the brand ladder's bright stops.
气质：GitHub README、开发者文章里的深底技术图；等宽字体 + 深灰蓝底 + 品牌梯度亮档做霓虹色。
与其他三风格的差异：唯一的暗色风格；底色 `#111520` 由主题文本基色 `#1a1d24` 派生（不是 slate 蓝黑 `#0f172a`，也不是纯黑）；accent 不是任意霓虹，全部取自各语义色的亮档（`*-text-hover` 档位），暗底上可读且与亮色风格同源。

## Contents

- Color Tokens
- Typography
- Design Principles
- Node Templates
- Glow Effect
- Arrow System
- Container & Background
- Full style block
- SVG Template and ViewBox
- Signature checklist

## Color Tokens

| Token | Value | Usage |
|---|---|---|
| Canvas top | `#111520` | 背景渐变起点（主题文本基色 `#1a1d24` 压暗，禁用纯黑） |
| Canvas bottom | `#1a1f2b` | 背景渐变终点 |
| Panel fill | `#1c2230` | 节点/面板底 |
| Panel fill deep | `#161b26` | 容器底（比节点更沉一档） |
| Panel stroke | `#303848` | 中性描边 |
| Text primary | `#e6e9f0` | 标题、节点文字 |
| Text secondary | `#9aa3b2` | 副标题、箭头标签 |
| Text muted | `#5c6473` | 大写类型标签、禁用文字 |
| Brand bright | `#4586ff` | 主流程箭头、start、ai_llm 描边（primary 亮档） |
| Success bright | `#73d13d` | end / context（success 亮档） |
| Warning bright | `#ffbb33` | warning / decision / human（warning 亮档） |
| Error bright | `#fc746f` | error（error 亮档） |
| Info bright | `#7aadff` | secondary（info 亮档） |
| Purple bright | `#a78bfa` | tertiary / feedback（quality 紫亮档） |

## Typography

```
font-family: "SF Mono", "JetBrains Mono", "Fira Code", "Cascadia Code",
             Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace
Title 24px / 700        Section 15px / 700, UPPERCASE
Node label 15px / 500   Caption & arrow label 12px / 400
letter-spacing: 0.02em for labels
```

**Rule**: 全图等宽字体，包括标题 —— 终端质感来自字体一致性；中文回退到 PingFang SC 时保持同字号，等宽与中文混排时字号不小于 11px，否则暗底可读性崩坏。

## Design Principles

- **Dark fills, bright strokes** — 本风格反转亮色规则：填充深、描边亮，颜色语义由描边承担。
- **Accents from the brand ladder only** — 六个亮档色全部来自品牌梯度，不引入梯度外霓虹色。
- **Monospace everywhere** — 标题到标签都是等宽栈。
- **Glow is optional and rare** — 最多给 1-2 个关键节点加发光，且导出 PNG 前确认渲染器支持 filter。
- **No pure black, no pure white** — 底不低于 `#111520`，文字不高于 `#e6e9f0`。

## Node Templates（12 语义角色）

共享属性：`rx="6"`、`stroke-width="1.25"`、文字色 `#e6e9f0`；填充统一 `#1c2230`（inactive/code_block 除外），语义全部由描边色表达。

| Role | Fill | Stroke | Text | Shape |
|---|---|---|---|---|
| primary | #1c2230 | #303848 | #e6e9f0 | rect |
| secondary | #1c2230 | #7aadff | #e6e9f0 | rect |
| tertiary | #1c2230 | #a78bfa | #e6e9f0 | rect |
| start | #1c2230 | #4586ff | #4586ff（`.st` class） | pill (rx=22) |
| end | #1c2230 | #73d13d | #e6e9f0 | rect |
| warning | #1c2230 | #ffbb33 | #e6e9f0 | rect |
| decision | #1c2230 | #ffbb33 | #e6e9f0 | diamond |
| ai_llm | #1c2230 | #4586ff | #e6e9f0 | rect |
| inactive | #161b26 | #303848 | #5c6473 | rect |
| error | #1c2230 | #fc746f | #e6e9f0 | rect |
| pill_label | #161b26 | #303848 | #9aa3b2 | pill (rx=11, 小尺寸) |
| code_block | #0e1219 | #303848 | #9aa3b2 | rect (rx=4) |

start 与 ai_llm 共用品牌蓝描边，靠造型区分（pill vs rect）；decision 与 warning 共用琥珀描边，靠 diamond 造型区分。

```xml
<!-- Standard node -->
<g>
  <rect x="100" y="150" width="170" height="48" rx="6"
        fill="#1c2230" stroke="#4586ff" stroke-width="1.25"/>
  <text x="185" y="174" class="nm" text-anchor="middle" dominant-baseline="central">LLM 调用</text>
</g>
```

## Glow Effect（可选，仅关键节点）

```xml
<defs>
  <filter id="glow-brand" x="-40%" y="-40%" width="180%" height="180%">
    <feGaussianBlur stdDeviation="3" result="blur"/>
    <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
</defs>
<rect filter="url(#glow-brand)" stroke="#4586ff" .../>
```

带 filter 的元素与 viewBox 边缘保持 ≥30px 距离，否则部分渲染器会裁掉一侧描边；cairosvg 对 filter 支持有限，导出 PNG 异常时先删 filter。

## Arrow System

箭头头部用实心三角，颜色随连线；线宽 1.5。

| Connector | Color | Width | Dash |
|---|---|---|---|
| Primary flow | #4586ff | 1.5 | none |
| Optional flow | #5c6473 | 1.25 | 5 4 |
| Feedback loop | #a78bfa | 1.5 | none |
| Human override | #ffbb33 | 1.5 | 5 4 |
| Context link | #73d13d | 1.5 | none |
| Error path | #fc746f | 1.5 | none |

```xml
<defs>
  <marker id="arrow-primary" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#4586ff"/>
  </marker>
  <marker id="arrow-optional" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#5c6473"/>
  </marker>
  <marker id="arrow-feedback" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#a78bfa"/>
  </marker>
  <marker id="arrow-human" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#ffbb33"/>
  </marker>
  <marker id="arrow-context" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#73d13d"/>
  </marker>
  <marker id="arrow-error" viewBox="0 0 8 8" refX="7" refY="4"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#fc746f"/>
  </marker>
</defs>
```

## Container & Background

```xml
<!-- 背景渐变 -->
<defs>
  <linearGradient id="bg-grad" x1="0%" y1="0%" x2="100%" y2="100%">
    <stop offset="0%" stop-color="#111520"/>
    <stop offset="100%" stop-color="#1a1f2b"/>
  </linearGradient>
</defs>
<rect width="100%" height="100%" fill="url(#bg-grad)"/>

<!-- Title：左上角，模拟终端提示符 -->
<text x="48" y="46" class="ttl">$ 图表标题</text>

<!-- 容器面板 -->
<g>
  <rect x="80" y="120" width="420" height="260" rx="8"
        fill="#161b26" stroke="#303848" stroke-width="1.25"/>
  <text x="100" y="146" class="tag">SUBSYSTEM</text>
</g>

<!-- 虚线软分组 -->
<rect x="80" y="120" width="420" height="260" rx="8"
      fill="none" stroke="#303848" stroke-width="1" stroke-dasharray="5 4"/>
```

## Full `<style>` Block

```xml
<style>
  text { font-family: "SF Mono", "JetBrains Mono", "Fira Code", "Cascadia Code", Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; letter-spacing: 0.02em; }
  .ttl { font-size: 24px; font-weight: 700; fill: #e6e9f0; }
  .sub { font-size: 15px; font-weight: 700; fill: #9aa3b2; letter-spacing: 0.08em; }
  .nm  { font-size: 15px; font-weight: 500; fill: #e6e9f0; }
  .sm  { font-size: 12px; fill: #9aa3b2; }
  .tag { font-size: 12px; font-weight: 700; fill: #5c6473; letter-spacing: 0.08em; }
  .al  { font-size: 12px; fill: #9aa3b2; }
  .st  { font-size: 15px; font-weight: 600; fill: #4586ff; }
  .fn  { font-size: 12px; fill: #9aa3b2; }
</style>
```

文字颜色一律由 class 承担：普通节点文字用 `.nm`，start 节点文字用 `.st`。CSS class 规则的优先级高于 `fill` 展示属性，需要特殊颜色就使用专用 class。

## SVG Template

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600" width="960" height="600">
  <style><!-- Full style block 见上 --></style>
  <defs>
    <!-- bg-grad + 6 个 arrow marker + 可选 glow filter -->
  </defs>
  <rect width="100%" height="100%" fill="url(#bg-grad)"/>
  <text x="48" y="46" class="ttl">$ 图表标题</text>
  <!-- 容器 → 连线 → 节点 → 图例 -->
</svg>
```

### ViewBox Recommendations

| Diagram | ViewBox |
|---|---|
| 简单流程 | 0 0 960 600 |
| 中型 | 0 0 1200 760 |
| 复杂 / 分组架构 | 0 0 1400 920 |

## Prompt cues

- 中文：`暗色`、`深色`、`黑底`、`暗黑风`、`终端风`、`极客风`、`夜间模式`
- English: `dark`, `dark mode`, `terminal style`, `hacker style`
- Copyable cue: `用 Style 2 Dark Terminal：深灰蓝渐变底、等宽字体、深填充亮描边、品牌梯度亮档做霓虹色。`

## Signature checklist

- 深灰蓝渐变底（`#111520` → `#1a1f2b`），非纯黑
- 全图等宽字体，标题带 `$ ` 前缀
- 深填充 + 亮描边：语义色全在描边上
- accent 全部来自品牌梯度亮档（蓝 `#4586ff` / 绿 `#73d13d` / 琥珀 `#ffbb33` / 红 `#fc746f` / 紫 `#a78bfa`）

## Comparable Styles

| Style | 画布 | 主强调色 | 字体 | 气质 |
|---|---|---|---|---|
| 1 Notion Clean | `#ffffff` 纯白 | 品牌蓝 `#1d63ff` | 系统 sans | 文档、安静 |
| **2 Dark Terminal** | `#111520` 深灰蓝 | 品牌蓝亮档 `#4586ff` | 等宽 | 极客、GitHub |
| 3 Cloud Fabric | `#f0f7ff` 云蓝 | 品牌蓝 `#1d63ff` | 系统 sans | 部署拓扑、正式 |
| 4 Hand Sketch | `#fffdf7` 纸白 | 墨色 + 四色马克笔 | 手写体 | 白板、轻松 |

**When to choose Style 2**: 用户明确要暗色/深色/终端感时 —— GitHub README、暗色主题技术博客、代码向分享材料。
