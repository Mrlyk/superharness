# Connector Routing

本文件定义非时序图连接的端口、走廊和路径算法。所有数值取自 `geometry-contract.md`；画连接前必须同时读取两个文件。

## Contents

- Port side and slot
- Corridor lanes
- Crossing bridges
- Perpendicular entry and exit
- Route shapes
- Routing process
- Completion criteria

## Port side and slot

每个节点有 top、right、bottom、left 四条边，每条边可分配多个 slot：`side@0`、`side@+1`、`side@-1`、`side@+2`、`side@-2`。`@0` 位于边中心，其余 slot 按 `PORT_SLOT_GAP` 沿边错开。

分配过程：

1. 列出节点的全部入边和出边。
2. 优先选择朝向另一端节点的边。
3. 同一边上的连接按 `0, +1, -1, +2, -2` 分配唯一 slot。
4. slot 到节点角保持 `PORT_CORNER_CLEARANCE`。
5. 边长不足时增大节点，或把低优先级连接移到相邻边。

容纳 `n` 个同侧 slot 的最小边长：

```text
2 × PORT_CORNER_CLEARANCE + (n - 1) × PORT_SLOT_GAP
```

完成端口分配后，不允许两个箭头头落在同一坐标。

## Corridor lanes

先为每条连接选择自然走廊，再检测与已规划连接重叠的水平或垂直路径段。距离小于 `CORRIDOR_CONFLICT_TOLERANCE` 且投影区间重叠时，视为共享走廊。

共享走廊使用 `lane 0, +1, -1, +2, -2`，实际坐标由 `lane × CORRIDOR_LANE_GAP` 得出。lane 是 DiagramSpec 中的稳定标识，具体坐标是派生值。

## Crossing bridges

先通过移动节点、调整端口和切换 corridor lane 消除交叉。仍然存在的交叉，在后绘制的低优先级连接上加入半径为 `CROSSING_BRIDGE_RADIUS` 的跨桥弧。

水平路径模板：

```xml
<path d="M {start_x} {y} L {cross_x-radius} {y}
         A {radius} {radius} 0 0 1 {cross_x+radius} {y}
         L {end_x} {y}" .../>
```

垂直路径使用相同半径向右侧跨桥。每个跨桥点写入 DiagramSpec 的 waypoints 或注释，便于视觉复查。

## Perpendicular entry and exit

连接离开或进入节点时沿节点边的法线方向前进。首段和末段长度至少为 `PORT_STUB`：

- right：水平向右离开；left：水平向左离开。
- top：垂直向上离开；bottom：垂直向下离开。
- 进入方向与对应离开方向相反。

转折发生在 stub 之后。路径与无关节点保持 `ROUTE_CLEARANCE`。

## Route shapes

| Shape | Use |
|---|---|
| straight | 两端端口在同一轴且路径无障碍 |
| L-shape | 不同轴端口，一次转折即可保持垂直进出 |
| Z-shape | 同轴相对端口需要中间走廊 |
| S-shape | 不同轴端口需要首尾 stub 和独立走廊 |
| U-shape | feedback 或返回路径需要绕到主流程外侧 |

路径模板：

```text
straight: M p1 L p2
L-shape:  M p1 L turn L p2
Z-shape:  M p1 L lane-a L lane-b L p2
S-shape:  M p1 L stub-a L lane-a L lane-b L p2
U-shape:  M p1 L outer-a L outer-b L p2
```

Hand Sketch 保留相同端口、stub、lane 和 waypoint；落笔时只把直线段转换为端点切线仍沿法线方向的微弧。

## Routing process

对每条连接按顺序执行：

1. 路由 primary 主流程，再处理其他语义。
2. 选择 source 和 target 的 side@slot。
3. 添加首尾 stub，选择最少转折的 route shape。
4. 绕开节点、标题、标签、图例和容器标题区域。
5. 分配 corridor lane，消除共享路径段。
6. 调整节点或 lane 消除交叉；剩余交叉添加 bridge。
7. 复核垂直进出、clearance、方向和 marker。

## Completion criteria

- 每条连接具有唯一 source/target port slot。
- 两条连接没有共享路径段或重叠箭头头。
- 路径不穿过无关节点、标题、标签和图例。
- 所有首尾段满足 `PORT_STUB`，路径满足 `ROUTE_CLEARANCE`。
- 每个无法消除的交叉都有明确 bridge。
- marker 与 `color-semantics.md` 的连接语义一致。
