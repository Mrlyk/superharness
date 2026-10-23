# Geometry Contract

本文件是跨风格几何数值的单一事实源。模式和路由文件引用 token 名称；风格文件可以调整视觉 token 和推荐 viewBox，不能降低本文件的间距与安全门禁。

## Geometry tokens

| Token | Value | Applies to | Rationale |
|---|---:|---|---|
| `GRID_UNIT` | 10px | 节点、容器、自然走廊锚点 | 便于手算和稳定对齐 |
| `NODE_GAP_X` | 80px | 节点边缘的水平净距 | 为标签和连接保留走廊 |
| `NODE_GAP_Y` | 60px | 节点边缘的垂直净距 | 容纳连接与短标签 |
| `WORKFLOW_CENTER_STEP` | 200px | 水平工作流中心距 | 覆盖常用节点宽度与净距 |
| `PARALLEL_CENTER_STEP` | 120px | 并列节点中心距 | 保持分支可辨识 |
| `CANVAS_PADDING` | 48px | 最外层内容到画布 | 给标题和渲染裁切留余量 |
| `CONTAINER_GUTTER` | 24px | 节点到所属容器 | 给容器标题和边界留空 |
| `CONTAINER_NESTED_GAP` | 16px | 子容器到父容器 | 区分相邻边界并控制嵌套宽度 |
| `PORT_STUB` | 20px | 端口到第一个转折 | 保证垂直进出节点边 |
| `PORT_CORNER_CLEARANCE` | 20px | 端口到节点角 | 防止箭头头与圆角冲突 |
| `PORT_SLOT_GAP` | 12px | 同一边上的端口 slot | 分离多个箭头头 |
| `CORRIDOR_LANE_GAP` | 12px | 同一走廊的平行 lane | 让并行路径保持可辨识 |
| `CORRIDOR_CONFLICT_TOLERANCE` | 8px | 共享走廊检测 | 覆盖常用线宽和抗锯齿误差 |
| `CROSSING_BRIDGE_RADIUS` | 8px | 无法消除的交叉 | 桥形清楚且不过度突出 |
| `ROUTE_CLEARANCE` | 20px | 路径到无关节点 | 避免路径贴边造成误读 |
| `SEQUENCE_HEADER_HEIGHT` | 80px | 时序图参与者标题区 | 为参与者节点和标题留空 |
| `SEQUENCE_PARTICIPANT_GAP` | 180px | 生命线中心距 | 容纳消息标签和 activation |
| `SEQUENCE_MESSAGE_GAP` | 50px | 相邻消息的垂直距离 | 保持时间顺序可扫读 |
| `SEQUENCE_ACTIVATION_WIDTH` | 12px | activation 矩形宽度 | 贴合生命线且保持可见 |
| `SEQUENCE_FRAME_GUTTER` | 16px | frame 到内部消息 | 分离 frame 边界和标签 |

## Coordinate rules

- 节点、容器和自然走廊锚点对齐 `GRID_UNIT`。
- 端口 slot、走廊 lane、跨桥弧、旋转和 Hand Sketch 笔迹是派生坐标，可以离开基础网格。
- 水平间距和垂直间距指元素边缘之间的净距。
- 标准节点尺寸为 140–180px 宽、48–64px 高；需要多个同侧端口时按端口容量公式增大对应边长。
- 画布不足时扩大 viewBox，保持 token 数值不变。

## Completion criteria

- 所有基础锚点落在网格上。
- 任意两个无包含关系的节点包围盒不重叠，并满足对应净距。
- 节点到容器、内容到画布满足 gutter 和 padding。
- 每条非时序连接满足 port、corridor、bridge 和 clearance token。
- 时序图消息、生命线、activation 和 frame 使用 sequence token。
