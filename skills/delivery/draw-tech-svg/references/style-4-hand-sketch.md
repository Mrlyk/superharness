# Style 4 — Hand Sketch（Keynote 手绘）

Keynote-presentation hand-drawn look, hand-authored for this skill (no generator, no external library).
气质：Apple 发布会 keynote 里的手绘示意 —— 干净的白板笔笔迹、四角出头的手画框、弧线箭头、手写字标注。适合分享稿、头脑风暴记录、想降低「官方感」的配图。
与其他三风格的差异：唯一用「笔迹」而非「图形」作画的风格；最近的同类是 Style 1（同为亮底低密度），Style 1 是印刷排版感，本风格是一个人在白板前画给你看的感觉。

## Contents

- Keynote 笔触五法
- Color Tokens
- Typography
- Design Principles
- Node Templates
- Arrow System
- Container & Background
- Full style block
- SVG Template and ViewBox
- Signature checklist

## Keynote 笔触五法（全部几何手段，零 filter 依赖）

Keynote 手绘的核心是「干净的手绘」：像用白板笔一笔一笔画出来，笔迹平滑、线宽恒定，识别度来自笔画的起收方式。滤镜（feTurbulence 等）在 cairosvg、旧版 librsvg 下渲染不稳，以下手法在任何渲染器所见即所得：

1. **四角出头交叉**（招牌）：矩形由四笔画成，每笔在角上越过相邻笔 3px，形成小十字出头 —— 手画框的最强识别特征。实现：一个 `<path>` 含四段子路径（各以 `M` 起笔），每段两端超出角点 3px。
2. **一边一弯**：每笔用一个 `Q` 控制点，偏离直线 1-2px —— 白板笔的自然弧度。弯度收在 2px 内，笔迹保持「画得稳」的观感。
3. **恒定线宽 + 圆头**：全图 `stroke-width="2"`、`stroke-linecap="round" stroke-linejoin="round"`，一支笔画到底。
4. **填充内缩**：颜色填充用内缩 2px 的圆角 `<rect>`（无描边）垫在笔迹层下面 —— 手涂色总是涂不满框。
5. **微旋转**：每个节点包一层 `<g transform="rotate(r cx cy)">`，r 按节点序号循环取 `-0.8 / 0.4 / -0.4 / 0.8`（度）。确定性循环，同一图重画结果一致。

## Color Tokens

| Token | Value | Usage |
|---|---|---|
| Canvas | `#fffdf7` | 纸白（比纯白暖一丝的白板底） |
| Ink | `#1a1d24` | 墨线：中性节点笔迹、正文（主题文本基色当墨色） |
| Pencil | `#9498a0` | 铅笔灰：inactive、辅助虚线 |
| Pen blue | `#1d63ff` | 蓝色马克笔：主流程箭头、start、ai_llm（品牌主色） |
| Pen green | `#52c41a` | 绿色马克笔：end、数据/上下文流 |
| Pen amber | `#f59e0b` | 琥珀马克笔：warning、decision、人工介入 |
| Pen red | `#ef4444` | 红色马克笔：error 与故障路径 |
| Pen purple | `#5b3a9b` | 紫色马克笔：tertiary、回路 |
| Highlight blue | `#e8f3ff` | 蓝荧光内衬（start / ai_llm） |
| Highlight amber | `#fffae6` | 黄荧光内衬 / 便签纸 |
| Highlight green / red | `#f6ffed` / `#fff2f0` | end / error 内衬 |
| Highlight purple | `#ede6ff` | tertiary 内衬 |

## Typography

```
font-family: "Hannotate SC", "Wawati SC", "Chalkboard SE", "Comic Sans MS",
             "PingFang SC", "Microsoft YaHei", sans-serif
Title 26px / 700        Section 16px / 700
Node label 16px / 400   Caption & arrow label 13px / 400
```

**Rule**: 手写字体只保证 macOS（Hannotate SC 手札体）与 Windows（Comic Sans MS，仅英文）有效，其余环境回退 PingFang SC —— 回退后图仍然成立，因为手绘感主要由笔触几何承担，字体是加成。关键信息全部放在文字内容本身，视觉效果只做氛围。

## Design Principles

- **Clean strokes, not noise** — 笔迹平滑微弯（≤2px），识别度来自四角出头与圆头笔帽；画面保持「画得稳」。
- **Ink first, color second** — 结构用墨线画，五支彩笔只标语义重点；黑白打印后结构依然完整。
- **Open V arrowheads** — 箭头头部永远是两笔开放 V（stroke 实现）—— 开放头是手绘识别的一半。
- **Highlight = 荧光笔** — 语义底色是内缩的低饱和荧光内衬；深色大面积出现时手绘感立即消失。
- **Grid stays, edges loosen** — 节点中心仍落在 `GRID_UNIT` 网格，松弛感来自笔触与确定性微旋转；连线端点精确接到笔迹框边。

## Node Templates（12 语义角色）

共享属性：笔迹层 `stroke-width="2"`、`stroke-linecap="round" stroke-linejoin="round"`、`fill="none"`；填充层为内缩 2px 的圆角 rect。

| Role | 填充层 | 笔迹色 | Text | Shape |
|---|---|---|---|---|
| primary | none | #1a1d24 | #1a1d24 | 四笔出头 rect |
| secondary | #f0f7ff | #1a1d24 | #1a1d24 | 四笔出头 rect |
| tertiary | #ede6ff | #5b3a9b | #1a1d24 | 四笔出头 rect |
| start | #e8f3ff | #1d63ff | #1d63ff（`.st` class） | 一笔环线 pill |
| end | #f6ffed | #52c41a | #1a1d24 | 四笔出头 rect |
| warning | #fffae6 | #f59e0b | #1a1d24 | 四笔出头 rect |
| decision | #fffae6 | #f59e0b | #1a1d24 | 两笔交叉 diamond |
| ai_llm | #e8f3ff | #1d63ff | #1a1d24 | 四笔出头 rect |
| inactive | none | #9498a0 dashed 5 4 | #9498a0 | 四笔出头 rect |
| error | #fff2f0 | #ef4444 | #1a1d24 | 四笔出头 rect |
| pill_label | #fffdf7 | #1a1d24 (1.5) | rgba(26,29,36,0.65) | 一笔环线 pill 小尺寸 |
| code_block | #f9fafc | #9498a0 (1.5) | rgba(26,29,36,0.65) | 四笔出头 rect, mono |

**四笔出头矩形**（节点 x=100, y=150, w=160, h=52；每笔两端越过角点 3px、中点偏 2px）：

```xml
<g transform="rotate(-0.8 180 176)">
  <rect x="102" y="152" width="156" height="48" rx="6" fill="#f0f7ff"/>
  <path d="M 97,151 Q 180,148 263,150
           M 261,147 Q 263,176 260,205
           M 263,201 Q 180,204 97,202
           M 99,205 Q 97,176 100,147"
        fill="none" stroke="#1a1d24" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="180" y="177" class="nm" text-anchor="middle" dominant-baseline="central">节点名称</text>
</g>
```

其余尺寸按同一公式推：横笔 `M x-3,y+1 Q x+w/2,y-2 x+w+3,y`；竖笔 `M x+w+1,y-3 Q x+w+3,y+h/2 x+w,y+h+3`；下横与左竖同理反向。

**一笔环线 pill**（start，x=104, y=240, w=148, h=50；起收笔在左上交叠出头）：

```xml
<g transform="rotate(0.4 178 265)">
  <rect x="108" y="243" width="140" height="44" rx="22" fill="#e8f3ff"/>
  <path d="M 132,240 Q 180,238 226,240 Q 252,242 252,265 Q 252,288 226,290
           Q 180,292 130,290 Q 104,288 104,264 Q 104,242 136,240"
        fill="none" stroke="#1d63ff" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="178" y="266" class="st" text-anchor="middle" dominant-baseline="central">用户输入</text>
</g>
```

**两笔交叉 diamond**（decision，中心 cx=350, cy=264；上笔 ∧ 下笔 ∨，在左右顶点交叉出头 8px）：

```xml
<g transform="rotate(-0.4 350 264)">
  <polygon points="350,226 392,264 350,302 308,264" fill="#fffae6"/>
  <path d="M 302,268 L 350,221 L 398,268
           M 302,260 L 350,307 L 398,260"
        fill="none" stroke="#f59e0b" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="350" y="265" class="sm" fill="#1a1d24" text-anchor="middle" dominant-baseline="central">是否通过?</text>
</g>
```

**便签注释**（callout 场景）：

```xml
<g transform="rotate(0.8 640 130)">
  <path d="M 582,102 L 699,104 L 697,157 L 686,159 L 688,148 L 581,150 Z"
        fill="#fffae6" stroke="#1a1d24" stroke-width="1.5"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="638" y="128" class="sm" text-anchor="middle">手写备注</text>
</g>
```

## Arrow System

连线一律 `Q` 弧线（控制点偏直线 4-8px），像一笔挥出去的白板笔；箭头头部开放 V，用 stroke 实现。

| Connector | Color | Width | Dash |
|---|---|---|---|
| Primary flow | #1d63ff | 2 | none |
| Optional flow | #9498a0 | 1.75 | 6 5 |
| Feedback loop | #5b3a9b | 2 | none |
| Human override | #f59e0b | 2 | 6 5 |
| Context link | #52c41a | 2 | none |
| Error path | #ef4444 | 2 | none |

```xml
<defs>
  <marker id="arrow-primary" viewBox="0 0 12 12" refX="10" refY="6"
          markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <polyline points="2,1.5 10.5,6 1.5,10" fill="none" stroke="#1d63ff"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
  <marker id="arrow-optional" viewBox="0 0 12 12" refX="10" refY="6"
          markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <polyline points="2,1.5 10.5,6 1.5,10" fill="none" stroke="#9498a0"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
  <marker id="arrow-feedback" viewBox="0 0 12 12" refX="10" refY="6"
          markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <polyline points="2,1.5 10.5,6 1.5,10" fill="none" stroke="#5b3a9b"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
  <marker id="arrow-human" viewBox="0 0 12 12" refX="10" refY="6"
          markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <polyline points="2,1.5 10.5,6 1.5,10" fill="none" stroke="#f59e0b"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
  <marker id="arrow-context" viewBox="0 0 12 12" refX="10" refY="6"
          markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <polyline points="2,1.5 10.5,6 1.5,10" fill="none" stroke="#52c41a"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
  <marker id="arrow-error" viewBox="0 0 12 12" refX="10" refY="6"
          markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <polyline points="2,1.5 10.5,6 1.5,10" fill="none" stroke="#ef4444"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </marker>
</defs>

<!-- 水平连线：控制点向上弓 5px -->
<path d="M 266,176 Q 314,171 362,175" fill="none" stroke="#1d63ff" stroke-width="2"
      stroke-linecap="round" marker-end="url(#arrow-primary)"/>
```

L/Z 型正交路由照常规划（见 connector-routing.md），落笔时把每段直线换成 `Q` 微弧、拐角处两段弧自然衔接 —— 路由几何不变，只有笔迹变。

## Container & Background

```xml
<!-- 纸白画布 -->
<rect width="100%" height="100%" fill="#fffdf7"/>

<!-- Title：左上角，下面一条手画下划线 -->
<text x="48" y="52" class="ttl">图表标题</text>
<path d="M 48,64 Q 120,68 208,63" fill="none" stroke="#1d63ff" stroke-width="2.5"
      stroke-linecap="round"/>

<!-- 手绘分组框：四笔出头大矩形 + 铅笔虚线 -->
<g transform="rotate(-0.4 340 300)">
  <path d="M 81,122 Q 340,119 599,121
           M 597,118 Q 600,300 598,479
           M 600,477 Q 340,481 81,479
           M 83,482 Q 80,300 82,118"
        fill="none" stroke="#9498a0" stroke-width="1.75" stroke-dasharray="8 6"
        stroke-linecap="round" stroke-linejoin="round"/>
  <text x="100" y="146" class="sub">分组名称</text>
</g>

<!-- 荧光笔强调（关键节点后垫一块，先画） -->
<rect x="94" y="146" width="176" height="62" rx="10" fill="#fffae6"
      transform="rotate(-0.8 182 177)"/>
```

## Full `<style>` Block

```xml
<style>
  text { font-family: "Hannotate SC", "Wawati SC", "Chalkboard SE", "Comic Sans MS", "PingFang SC", "Microsoft YaHei", sans-serif; }
  .ttl { font-size: 26px; font-weight: 700; fill: #1a1d24; }
  .sub { font-size: 16px; font-weight: 700; fill: rgba(26,29,36,0.65); }
  .nm  { font-size: 16px; fill: #1a1d24; }
  .sm  { font-size: 13px; fill: rgba(26,29,36,0.65); }
  .al  { font-size: 13px; fill: rgba(26,29,36,0.65); }
  .st  { font-size: 16px; font-weight: 700; fill: #1d63ff; }
  .fn  { font-family: "SF Mono", Menlo, Consolas, monospace; font-size: 13px; fill: rgba(26,29,36,0.65); }
</style>
```

文字颜色一律由 class 承担：普通节点文字用 `.nm`，start 节点文字用 `.st`。CSS class 规则的优先级高于 `fill` 展示属性，需要特殊颜色就使用专用 class。

## SVG Template

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600" width="960" height="600">
  <style><!-- Full style block 见上 --></style>
  <defs><!-- 6 个开放 V marker 见上 --></defs>
  <rect width="100%" height="100%" fill="#fffdf7"/>
  <text x="48" y="52" class="ttl">图表标题</text>
  <path d="M 48,64 Q 120,68 208,63" fill="none" stroke="#1d63ff" stroke-width="2.5" stroke-linecap="round"/>
  <!-- 荧光笔涂块（最先画） → 分组框 → 连线 → 节点 → 便签注释 -->
</svg>
```

### ViewBox Recommendations

| Diagram | ViewBox |
|---|---|
| 简单流程 | 0 0 960 600 |
| 中型 | 0 0 1200 760 |
| 复杂（手绘风建议拆图，单图 ≤12 节点） | 0 0 1400 900 |

## Prompt cues

- 中文：`手绘`、`手绘风`、`白板风`、`草图`、`涂鸦风`、`手写风`、`白板图`、`keynote 手绘`、`发布会风`
- English: `hand-drawn`, `sketch`, `whiteboard style`, `keynote style`, `doodle`
- Copyable cue: `用 Style 4 Hand Sketch：纸白底、四角出头的手画框、一边一弯的白板笔迹、开放 V 手写箭头、荧光笔内衬标语义。`

## Signature checklist

- 每个矩形四角都有小十字出头（四笔画框的笔画交叉）
- 笔迹平滑微弯、恒定线宽、圆头笔帽 —— 干净的白板笔感，画面无噪点
- 连线全是微弧 `Q`，箭头是两笔开放 V
- 墨线为主，蓝/绿/琥珀/红马克笔只出现在语义重点；标题带手画下划线，注释用便签纸

## Comparable Styles

| Style | 画布 | 主强调色 | 字体 | 气质 |
|---|---|---|---|---|
| 1 Notion Clean | `#ffffff` 纯白 | 品牌蓝 `#1d63ff` | 系统 sans | 文档、安静 |
| 2 Dark Terminal | `#111520` 深灰蓝 | 品牌蓝亮档 `#4586ff` | 等宽 | 极客、GitHub |
| 3 Cloud Fabric | `#f0f7ff` 云蓝 | 品牌蓝 `#1d63ff` | 系统 sans | 部署拓扑、正式 |
| **4 Hand Sketch** | `#fffdf7` 纸白 | 墨色 + 四色马克笔 | 手写体 | 白板、Keynote 手绘 |

**When to choose Style 4**: 用户明确要手绘/白板/草图/keynote 感 —— 分享稿、头脑风暴记录、给正式文档降低「官方感」的配图。正式评审材料用 Style 1 或 3。
