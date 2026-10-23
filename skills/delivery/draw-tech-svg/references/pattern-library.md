# Pattern Selection

本文件只负责模式选择和跨模式构图约束。选定模式后，按 `SKILL.md` 的分支路由只读取一个详细模式文件。

## Contents

- Pattern selector
- Selection priority
- Universal composition
- Density and combination limits
- Completion criteria

## Pattern selector

| 用户意图 | 主模式 | 阅读方向 |
|---|---|---|
| 顺序步骤或处理管线 | Linear Workflow | left-to-right |
| 重试、迭代或评估修订 | Feedback Loop Workflow | left-to-right |
| 决策、审批或路由分支 | Branch Workflow | left-to-right |
| 多个 worker 并行处理后汇总 | Parallel Fan-out / Fan-in | left-to-right |
| 参与者之间按时间发生消息交互 | Sequence Diagram | chronological |
| 前后、旧新或方案差异 | Split Comparison | left-to-right |
| 系统边界、模块归属或组件包含 | Grouped Architecture | left-to-right 或 top-to-bottom |
| 抽象层、依赖层或技术栈 | Layered Stack | top-to-bottom |
| 一个中心协调多个能力 | Hub-and-Spoke | center-to-outer |
| 共同归属、交集或融合区域 | Venn / Overlap | outer-to-inner |
| 给主图补充一项事实或说明 | Callout Annotation | 跟随主模式 |

“时序”要求参与者、生命线和消息顺序；流程步骤使用 Linear Workflow。两者不得互相代替。

## Selection priority

多个模式都可表达时，依次选择：

1. 阅读顺序最清楚的模式
2. 连线交叉最少的模式
3. 一眼最能支持 `main_claim` 的模式
4. 核心是差异时选择 Split Comparison
5. 核心是归属时选择 Grouped Architecture

无法得到唯一主模式时，根据内容默认：过程 → Linear Workflow；系统组件 → Grouped Architecture；时间有序的参与者消息 → Sequence Diagram；前后变化 → Split Comparison。混合后阅读顺序仍不清楚时拆成多张图。

## Universal composition

- 一张图只表达一个主张，其他内容提供证据。
- 观众在 3 秒内能够找到起点和主路径。
- 层级保持为标题、分组、节点、可选注释四层以内。
- 先用留白分组，语义归属仍不清楚时再加容器。
- 先完成布局、分组和连接逻辑，再应用语义色。
- 节点标签使用短名词或动宾短语；长文本进入注释或拆成 `<tspan>`。

## Density and combination limits

| 密度 | 节点量 | 次模式 | 注释 |
|---|---:|---:|---:|
| Simple | 3–5 | 0 | 0–1 |
| Medium | 6–12 | 0–1 | 1–3 |
| Dense | 13–20 | 0–1 | 1–3 |

Dense 只用于确实需要的架构或长流程，并保留明确分组。单图最多 20 个可见节点、4 种语义 accent、3 层容器、2 个回路和 5 个并行分支。

推荐组合：Grouped Architecture + Callout、Linear Workflow + Feedback Loop、Split Comparison + Simple Workflow、Parallel Fan-out + Grouped Architecture。一个组合只能有一个主模式。

## Completion criteria

- `main_claim` 能写成一句话。
- 主模式唯一，次模式最多一个。
- 阅读方向、密度和所选模式一致。
- 所选详细模式文件已读取。
