# 3.x 报告指标

使用实际安装目录下的脚本。`--runtime` 固定输出 `to-coder-metrics/2`，旧版不带此选项的入口仍用于历史效能快照兼容。

```sh
node <installed-to-coder>/scripts/collect-metrics.mjs [task-dir] --runtime \
  --repo <repository> --base <base-sha> --worktree \
  --session <session-id> --since <ISO-start> --until <ISO-end>
```

- `[task-dir]` 可省略；不能把全项目 trace 当作本次任务。
- `--base` 是确定的 Git 基准。`--worktree` 比较基准与当前工作区，包含暂存、未暂存、新增文件；仅比较已提交范围时替换为 `--head <head-sha>`。统计包含技能 Markdown，排除 `.superharness` 产物；二进制不计行数。
- `--since`、`--until` 必须成对传入。当前任务的起点可用本次请求时间或 Task 创建时间，结束取本次采集时间；历史任务用实际结束证据，不能用今天代替结束。时间范围和 session 未明确时输出 null/说明。
- Task 自身 `trace.jsonl` 提供任务范围内事实；Taskless 可用 `--trace <path>` 传本次已存在的证据文件，其事件需带选中的 `session_id`。

| JSON 字段 | 报告表达 |
| --- | --- |
| `skills.total_invocations` / `distinct_skills` / `items` | 已记录调用次数、技能种类、各技能调用次数。以会话 + 规范技能名 + invocation_id 去重；无法可靠去重的条目跳过并说明 |
| `duration.elapsed_minutes` | 时间跨度，含等待 |
| `duration.observed_active_minutes` | 记录覆盖的活跃时长；只累计相邻事件 ≤30 分钟的间隔，记录不足则 null；不等同完整工时 |
| `rework.total` / `items` | 已记录返工及原因/证据；无确认记录时为 null，不推定为零 |
| `change` / `change.files` | 选定 Git 范围的变更文件与增删行数；未指定基准则 null |
| `warnings` / 各字段 `note` | 影响解读的统计范围、采集缺口、损坏记录说明 |

## 返工证据

3.x 没有旧版 phase 回环。仅有“要求修改”或用户发了一条消息，无法证明已经发生返工。报告生成阶段不要为了数字补造记录。

本次工作中确实完成因用户纠偏、审查发现或验证发现导致的返工，且已有 diff/验证等证据时，可在任务 trace（无 Task 时使用本次工作证据文件）记录以下事实；同一次返工始终复用 `rework_id`。历史改动没有这类记录时直接说明缺口。

```json
{"ts":"<actual-completion-ISO>","event":"rework:completed","session_id":"<session-id>","rework_id":"<stable-fix-id>","cause":"review","detail":"<修复了什么具体问题>","evidence":"<实际改动或验证记录的路径/锚点>"}
```

`cause` 取 `user`、`review` 或 `verification`。计划内 RED → GREEN、格式修正、重复上报均不算新增返工。指标脚本汇总声明的事实；生成报告时还需读取 `evidence`，确认它对应实际改动与结果。
