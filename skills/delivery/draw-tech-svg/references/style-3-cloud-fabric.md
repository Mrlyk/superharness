# Style 3 — Cloud Fabric（亮色 · 云蓝拓扑）

Deployment-topology look inspired by cloud landing-zone maps, recolored with the brand-blue theme.
气质：云蓝画布 + 白卡片 + 嵌套边界徽章，回答「这个东西跑在哪里」；比 Style 1 更正式、更有工程图纸感。
与其他三风格的差异：唯一带背景网格与边界徽章（GLOBAL/REGION/NETWORK）的风格；画布是 info 浅蓝 `#f0f7ff` 而非纯白；节点一律白卡片，语义色只出现在描边与徽章上。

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

| Token | Value | Usage |
|---|---|---|
| Canvas | `#f0f7ff` | 画布（info-bg，不用纯白或灰底） |
| Grid line | `rgba(29,99,255,0.06)` | 背景网格，40px 间距（克制，放大才可见） |
| Card fill | `#ffffff` | 所有节点白卡片 |
| Boundary stroke | `#96c2ff` | 嵌套边界容器描边（primary-border） |
| Boundary fill | `rgba(232,243,255,0.5)` | 边界容器底（primary-bg 半透明） |
| Badge fill / text | `#1d63ff` / `#ffffff` | GLOBAL/REGION/NETWORK 边界徽章 |
| Text primary | `rgba(26,29,36,0.88)` | 标题、节点文字 |
| Text secondary | `rgba(26,29,36,0.65)` | 副标题、箭头标签、provider 元信息 |
| Text tertiary | `rgba(26,29,36,0.45)` | 辅助说明 |
| Primary | `#1d63ff` | 主流程与请求流量（primary） |
| Human | `#f59e0b` | 人工介入（human） |
| Context | `#52c41a` | 数据与上下文注入（context） |
| Feedback | `#5b3a9b` | 重试与迭代回路（feedback） |
| Error | `#ef4444` | 故障路径 |

## Typography

```
font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue",
             Arial, "PingFang SC", "Microsoft YaHei", sans-serif
Title 26px / 600            Boundary badge 11px / 700, UPPERCASE, letter-spacing 0.1em
Node label 16px / 500       Node meta（provider/region 元信息）12px / 400
Arrow label 12px / 400
```

**Rule**: 每个边界容器左上角一个徽章（GLOBAL / REGION / NETWORK / CLUSTER），徽章文字全大写 —— 归属层级由嵌套 + 徽章表达，禁止用背景色深浅表达层级，否则灰度打印时层级信息丢失。

## Design Principles

- **Ownership through nesting** — global → region → network 浅层嵌套（≤3 层），边界间距使用 `CONTAINER_NESTED_GAP`，节点距所属边界使用 `CONTAINER_GUTTER`。
- **White cards only** — 节点一律白底，语义色放描边；画布已有底色，节点再着色会脏。
- **Name every cross-boundary edge** — 跨边界连线必须标注机制（`公网 SLB`、`专线`、`service mesh`、`peering`）。
- **Geometric glyphs, no vendor logos** — 节点外轮廓保持 rect / pill / diamond；可在节点内部添加小型几何 glyph 表达存储、网关或用户。
- **Vertical ingress** — 入口流量从上往下走，同区域数据路径保持对齐。

## Node Templates（12 语义角色）

共享属性：白卡片 `fill="#ffffff"`、`rx="8"`、`stroke-width="1.5"`；语义由描边表达。

| Role | Fill | Stroke | Text | Shape |
|---|---|---|---|---|
| primary | #ffffff | #c7cbd1 | rgba(26,29,36,0.88) | rect |
| secondary | #ffffff | #a3c9ff | rgba(26,29,36,0.88) | rect |
| tertiary | #ffffff | #c9b8e8 | rgba(26,29,36,0.88) | rect |
| start | #ffffff | #1d63ff | #1d63ff（`.st` class） | pill (rx=24) |
| end | #ffffff | #b7eb8f | rgba(26,29,36,0.88) | rect |
| warning | #ffffff | #ffde85 | rgba(26,29,36,0.88) | rect |
| decision | #ffffff | #ffce5c | rgba(26,29,36,0.88) | diamond |
| ai_llm | #ffffff | #6ea5ff | rgba(26,29,36,0.88) | rect |
| inactive | #ffffff | #e2e5e9 | rgba(26,29,36,0.45) | rect |
| error | #ffffff | #ffc8c2 | rgba(26,29,36,0.88) | rect |
| pill_label | #e8f3ff | #96c2ff | #1d63ff | pill (rx=12, 小尺寸) |
| code_block | #f9fafc | #e2e5e9 | rgba(26,29,36,0.65) | rect (rx=6, mono) |

节点可加一行 11px 元信息（如 `杭州 Region · ACK`），放主标签下方，用 `.meta` class。

```xml
<!-- 白卡片节点 + 元信息 -->
<g>
  <rect x="120" y="200" width="180" height="56" rx="8"
        fill="#ffffff" stroke="#a3c9ff" stroke-width="1.5"/>
  <text x="210" y="222" class="nm" text-anchor="middle">订单服务</text>
  <text x="210" y="240" class="meta" text-anchor="middle">杭州 Region · ACK</text>
</g>
```

## Arrow System

箭头头部实心三角，线宽 1.75（拓扑图流量线略粗）。

| Connector | Color | Width | Dash | 本风格语义 |
|---|---|---|---|---|
| Primary flow | #1d63ff | 1.75 | none | 请求/流量主路径 |
| Optional flow | #9498a0 | 1.25 | 4 3 | 可选/推断路径 |
| Feedback loop | #5b3a9b | 1.5 | none | 重试/迭代回路 |
| Human override | #f59e0b | 1.5 | 4 3 | 人工介入/手动切流 |
| Context link | #52c41a | 1.5 | none | 数据/上下文注入 |
| Error path | #ef4444 | 1.5 | none | 故障/切流路径 |

marker id、dash 与含义遵守 `color-semantics.md`。跨边界只描述归属变化：连接按实际业务语义选择 marker，并标注 `公网 SLB`、`专线`、`service mesh` 或 `peering` 等机制。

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
```

## Container & Background

```xml
<!-- 画布 + 网格 -->
<defs>
  <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(29,99,255,0.06)" stroke-width="1"/>
  </pattern>
</defs>
<rect width="100%" height="100%" fill="#f0f7ff"/>
<rect width="100%" height="100%" fill="url(#grid)"/>

<!-- Title：左上角 -->
<text x="48" y="44" class="ttl">图表标题</text>

<!-- 边界容器 + 徽章（嵌套表达归属） -->
<g>
  <rect x="80" y="120" width="520" height="360" rx="12"
        fill="rgba(232,243,255,0.5)" stroke="#96c2ff" stroke-width="1.5"/>
  <rect x="96" y="108" width="64" height="20" rx="10" fill="#1d63ff"/>
  <text x="128" y="118" class="badge" text-anchor="middle" dominant-baseline="central">REGION</text>
  <text x="176" y="118" class="sub" dominant-baseline="central">杭州</text>
</g>
```

## Full `<style>` Block

```xml
<style>
  text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif; }
  .ttl   { font-size: 26px; font-weight: 600; fill: rgba(26,29,36,0.88); }
  .sub   { font-size: 15px; font-weight: 600; fill: rgba(26,29,36,0.65); }
  .nm    { font-size: 16px; font-weight: 500; fill: rgba(26,29,36,0.88); }
  .meta  { font-size: 12px; fill: rgba(26,29,36,0.45); }
  .badge { font-size: 11px; font-weight: 700; fill: #ffffff; letter-spacing: 0.1em; }
  .al    { font-size: 13px; fill: rgba(26,29,36,0.65); }
  .st    { font-size: 16px; font-weight: 600; fill: #1d63ff; }
  .fn    { font-family: "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace; font-size: 13px; fill: rgba(26,29,36,0.65); }
</style>
```

文字颜色一律由 class 承担：普通节点文字用 `.nm`，start 节点文字用 `.st`，徽章文字用 `.badge`。CSS class 规则的优先级高于 `fill` 展示属性，需要特殊颜色就使用专用 class。节点保持白卡片，start 的强调靠品牌蓝描边与文字（与「White cards only」原则一致）。

## SVG Template

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 720" width="1200" height="720">
  <style><!-- Full style block 见上 --></style>
  <defs><!-- grid pattern + 6 个 arrow marker --></defs>
  <rect width="100%" height="100%" fill="#f0f7ff"/>
  <rect width="100%" height="100%" fill="url(#grid)"/>
  <text x="48" y="44" class="ttl">图表标题</text>
  <!-- 边界容器（先画，含徽章） → 连线 → 节点 → 图例（拓扑图连线类型多，图例必须有） -->
</svg>
```

### ViewBox Recommendations

| Diagram | ViewBox |
|---|---|
| 单区域部署 | 0 0 1200 720 |
| 多区域 / 容灾 | 0 0 1400 800 |
| 复杂网络拓扑 | 0 0 1600 900 |

## Prompt cues

- 中文：`云部署`、`部署图`、`部署拓扑`、`多区域`、`容灾图`、`网络拓扑`、`云端风`、`淡蓝底`
- English: `deployment map`, `cloud topology`, `region map`, `landing zone`
- Copyable cue: `用 Style 3 Cloud Fabric：云蓝网格画布、白卡片、REGION/NETWORK 边界徽章、跨边界连接标注机制并保持原业务语义。`

## Signature checklist

- 云蓝画布 + 若隐若现的 40px 网格
- 嵌套边界 + 左上角实心蓝徽章（GLOBAL/REGION/NETWORK）
- 节点全白卡片、主标签下一行灰色元信息
- 跨边界连接带机制标注，并按实际业务语义使用对应 marker

## Comparable Styles

| Style | 画布 | 主强调色 | 字体 | 气质 |
|---|---|---|---|---|
| 1 Notion Clean | `#ffffff` 纯白 | 品牌蓝 `#1d63ff` | 系统 sans | 文档、安静 |
| 2 Dark Terminal | `#111520` 深灰蓝 | 品牌蓝亮档 `#4586ff` | 等宽 | 极客、GitHub |
| **3 Cloud Fabric** | `#f0f7ff` 云蓝 | 品牌蓝 `#1d63ff` | 系统 sans | 部署拓扑、正式 |
| 4 Hand Sketch | `#fffdf7` 纸白 | 墨色 + 四色马克笔 | 手写体 | 白板、轻松 |

**When to choose Style 3**: 部署/网络/多区域/容灾类图，或用户点名要「云端风、淡蓝底」的正式架构材料。普通流程图仍然用 Style 1。
