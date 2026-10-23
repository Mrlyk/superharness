---
name: new-context
description: Start a task in a fresh context with a concise handoff. Use when
  the user asks to execute a goal in a new context, session, or agent.
activation:
  policy: agent-auto
  reason_codes:
    - fresh-context-request
side_effects:
  - agent-spawn
task:
  materialize: none
requires: []
---

# New Context

整理以下四项交接，再按用户要求调用宿主的会话换窗、新会话或子 agent 工具。历史继承沿用所选工具的默认值，用户明确要求时再调整。

```text
目标
一句话说明要完成什么；带上必要的工作目录或资料路径。

用户最新原文
逐字保留与本目标有关的最新用户要求和补充；与旧决定冲突时以最新原文为准。

需要落实的行为
优先摘录原文中的动作和边界，保留默认、推荐、必须等原有强度。补充仍有效的决定、当前进度和必要来源；区分配置状态、推断与已验证结果。

本次交付产物
列出产物、位置和完成条件。给接手者注明：按用户原文核对归纳；只有运行或测试记录才标效果通过，仅有开关/配置时写“已配置，效果待验证”；推断标待确认。
```

接手后直接执行、验证并交付，避免重复交接。沿用用户指定的模型、分支和工作区。当前会话换窗时先保存交接，再换窗读取；无可用工具时返回交接文本，说明尚未启动。
