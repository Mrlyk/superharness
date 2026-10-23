# Sequence Diagram Pattern

时序图表达多个参与者之间按时间发生的消息交换。参与者沿水平方向排列，时间沿垂直方向向下推进。

## Contents

- DiagramSpec fields
- Layout
- Messages and activations
- Frames
- Render order
- Completion criteria

## DiagramSpec fields

```yaml
participants:
  - id: client
    label: Client
    semantic_type: start
    x: 160

messages:
  - order: 1
    from: client
    to: api
    label: 请求
    style: primary
    kind: sync | async | return | self
    activation: begin | continue | end | none
    frame: frame-id | none

frames:
  - id: retry-loop
    type: alt | opt | loop
    label: retry
    from_order: 3
    to_order: 5
```

参与者 `semantic_type` 使用 `color-semantics.md` 的 12 个角色。消息 `style` 使用同文件的 6 种连接语义。

## Layout

- 参与者标题节点位于顶部，x 坐标按 `SEQUENCE_PARTICIPANT_GAP` 排列。
- 每个参与者中心向下绘制中性虚线 lifeline。
- 第一条消息位于标题区下方；消息 y 坐标按 `SEQUENCE_MESSAGE_GAP` 递增。
- 画布高度至少覆盖 `SEQUENCE_HEADER_HEIGHT + 消息数 × SEQUENCE_MESSAGE_GAP + CANVAS_PADDING`。
- 参与者超过可读宽度时扩大 viewBox；保持参与者间距，不压缩消息标签。

## Messages and activations

- sync、async 和 return 都按 `order` 从上到下排列。
- 普通调用使用 primary；返回消息通常使用 optional；重试使用 feedback；人工介入使用 human；失败使用 error。
- self 消息从生命线向右绕回自身，使用独立小型 U-shape。
- activation 是贴合生命线的窄矩形，宽度使用 `SEQUENCE_ACTIVATION_WIDTH`；begin 开始，continue 延续，end 结束。
- 消息标签放在线上方并避开 activation 与 frame 标签。

## Frames

- alt、opt、loop frame 覆盖 `from_order` 到 `to_order` 对应的消息区域。
- frame 使用 soft_region 视觉，标签放在左上角预留区。
- frame 先于生命线和消息绘制，嵌套最多两层。
- alt 分支使用水平分隔线和短 guard 标签；loop 标签写出循环条件。

## Render order

```text
背景 → 标题 → frames → lifelines → messages → activations → participant 节点 → 消息/frame 标签 → 图例 → 动画
```

## Completion criteria

- participant id 唯一，每条消息的 from/to 都存在。
- order 是从 1 开始的连续整数，SVG 中的 y 顺序与 order 一致。
- frame 的消息范围有效，activation begin/end 成对。
- 消息箭头方向、标签和语义与用户描述一致。
- 生命线、消息标签、activation 和 frame 标签互不压盖。
