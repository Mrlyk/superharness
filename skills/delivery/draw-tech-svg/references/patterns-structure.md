# Structural Patterns

## Contents

- Grouped Architecture
- Layered Stack
- Hub-and-Spoke
- Completion criteria

所有几何数值引用 `geometry-contract.md`，所有连接路径引用 `connector-routing.md`。

## Grouped Architecture

适用于系统边界、模块、资源归属和包含关系。

- 先放置 outer_panel、inner_panel、soft_region，再放置内部节点。
- 容器之间保持 `NODE_GAP_Y` 或更大间隔，节点到容器使用 `CONTAINER_GUTTER`。
- 归属通过容器表达，交互通过连接表达。
- 跨容器边只能经过预留开口和走廊。
- 容器嵌套最多三层；概念性区域使用 soft_region。

完成标准：每个节点的归属唯一；边界与交互含义清楚；跨边界连接带机制或协议标签。

## Layered Stack

适用于层级、依赖或抽象层，层的顺序具有结构含义。

- 使用等宽水平带，从上到下排列。
- 同类层保持一致高度；层间距使用 `NODE_GAP_Y`。
- 层标签对齐；依赖边沿阅读方向连接相邻层。
- 只展示支持主张的跨层连接，把内部细节放入注释或拆图。

完成标准：最高抽象层位于顶部；层宽和标签对齐；依赖方向一致。

## Hub-and-Spoke

适用于一个中心协调者连接多个同级能力，连接表达关系而非时间。

- 中心节点位于画布中心并具有最高视觉权重。
- 3–6 个 spoke 均匀分布在圆或半圆上。
- spoke 到中心的半径保持一致，节点尺寸保持一致。
- 连接从节点边缘出发；多条边使用不同 `side@slot`。

完成标准：中心节点唯一；所有 spoke 视觉权重相近；连接不暗示不存在的执行顺序。

## Completion criteria

- 结构归属、层级或中心关系与 `main_claim` 一致。
- 容器、节点和走廊满足 `geometry-contract.md`。
- 每条业务连接满足 `connector-routing.md`。
