# Workflow Patterns

## Contents

- Linear Workflow
- Feedback Loop Workflow
- Branch Workflow
- Parallel Fan-out / Fan-in
- Completion criteria

所有几何数值引用 `geometry-contract.md` 的 token，所有连接路径引用 `connector-routing.md`。

## Linear Workflow

适用于大部分步骤按顺序执行、每一步自然进入下一步的过程。

结构：

- 使用 3–7 个主要步骤。
- 水平流程的节点中心使用 `WORKFLOW_CENTER_STEP`；竖向流程使用 `PARALLEL_CENTER_STEP`。
- 所有主流程节点共用同一行或同一列。
- start 放在阅读起点，处理步骤使用 primary 或 ai_llm，完成结果使用 end。
- 主路径使用 primary；仅在转换含义不明显时添加短连接标签。

完成标准：主路径是一条无歧义的连续线；节点顺序和用户描述一致；主路径没有回退或交叉。

## Feedback Loop Workflow

适用于生成、评估、修订、重试或人工介入。

结构：

- 先建立一条 Linear Workflow 主路径。
- 反馈边使用 feedback，并在主路径上方或下方预留独立走廊。
- 反馈边使用 U-shape；人工介入使用 human。
- 同一张图最多显示两个语义不同的回路，其余内部重试合并到标签或注释。

完成标准：主路径保持连续；每个回路都有明确起点、终点和触发含义；回路走廊不穿过节点。

## Branch Workflow

适用于一个选择会改变后续路径的审批、过滤、路由或 yes/no gate。

结构：

- 一个 decision diamond 接收一条主输入。
- 从 decision 发出 2–4 条平衡分支，每条分支带短标签。
- 分支目标沿与主阅读方向垂直的轴均匀排列。
- 分支确实汇合时才添加 merge；汇合边使用独立走廊。
- 普通处理步骤使用 primary 或 ai_llm，decision 只用于真实决策点。

完成标准：每条分支标签互斥且覆盖所有可见路径；分支连接没有共享路径段；汇合语义明确。

## Parallel Fan-out / Fan-in

适用于一个任务拆给多个并行 worker，随后聚合结果。

结构：

- 使用 2–5 个 worker；五个是保持单图可读性的上限。
- source 与 merge 在主轴两端对齐，worker 沿垂直轴使用 `PARALLEL_CENTER_STEP`。
- worker 尺寸一致；worker 使用 ai_llm 或 secondary，merge 使用 tertiary。
- source 与 merge 需要多个同侧端口时，使用 `side@slot`。节点边长按 `connector-routing.md` 的 slot 容量公式扩展。
- fan-out 和 fan-in 各自使用独立走廊，保持左右镜像关系。

完成标准：worker 数量、输入和输出一一对应；source/merge 没有重叠箭头头；所有分支都到达 merge 或明确标为独立输出。

## Completion criteria

- 主流程、分支、反馈和人工介入各自使用正确语义。
- 所有连接端口与走廊已经写入 DiagramSpec。
- 布局满足 `geometry-contract.md`，路径满足 `connector-routing.md`。
