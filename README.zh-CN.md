<h1 align="center">
  <strong>superharness</strong><br/>
</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/superharness"><img src="https://img.shields.io/npm/v/superharness.svg" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/superharness"><img src="https://img.shields.io/npm/dm/superharness.svg" alt="npm downloads" /></a>
  <a href="https://github.com/Mrlyk/superharness/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/superharness.svg" alt="license" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> &bull;
  <a href="#快速开始">快速开始</a> &bull;
  <a href="#工作流">工作流</a> &bull;
  <a href="#skills">Skills</a> &bull;
  <a href="#多平台支持">多平台支持</a>
</p>

<p align="center">
<sub>驾驭你的 AI 编码工具 &mdash; 工具无关的软件工程工作流引擎</sub><br />
  <sub>支持 Claude Code、Codex、Cursor、Qoder</sub>
</p>

## 这是什么？

Superharness 是一个**运行在 AI 编码工具内部的工作流程序**。它让你选择的 AI 编码代理遵循经过验证的软件工程纪律：需求澄清 → 任务拆解 → TDD 实现 → 两轴审查 → QA 验证，全程自动化。

AI 编码工具很强，但不受约束的强是危险的：跳过测试、偏离需求、写出能跑但没法维护的代码、没验证就宣布"完成"。Superharness 把开发纪律变成机制性强制执行的工作流，AI 无法用合理化借口绕过。

每个任务走同一条端到端工作流，按任务选择两种 **profile** 之一：**full**（默认）面向有分量的功能开发；**lite**（显式 `[lite]` 标记）面向小而明确的改动，只产出 1–3 个任务项并走更轻的实现循环。

<p align="center">
  <img src="./docs/images/superharness-arch-evolution-v2.svg" alt="Superharness 架构：implement 唯一核心 + 按需 toolkit 簇" width="100%" />
</p>

## 快速开始

```bash
npm install -g superharness
superharness init --platforms claude-code --template frontend
```

然后一切通过工作流入口驱动：

```bash
/superharness:go "你的需求或规格链接"
/superharness:go [lite] "小而明确的改动"
/superharness:go --task {task-id}        # 恢复已有任务
```

> [!IMPORTANT]
> **更新请运行 `superharness update`，不要重跑 `init`。** 它会先升级全局 CLI（`npm install superharness@latest -g`），再刷新已安装的 skills / agents / hooks 和平台配置，同时保留 `.superharness/spec/`、`config.yaml`、`workflow.md`、`worktree.yaml`。`--force` 重置 spec 与配置（需二次确认）；`-y` 跳过所有交互（CI 用）。

<details>
<summary><strong>选项</strong></summary>

`--template` 可选值：

| 模板 | 适用场景 |
|----------|---------|
| `frontend` | Web 前端项目 |
| `backend` | 后端 API 服务 |
| `ai-agent` | AI Agent 应用 |
| `fullstack` | 全栈项目 |
| `blank` | 空模板，自行定制 |

`--platforms` 可选值：`claude-code`、`cursor`、`codex`、`qoder`（已实现）；`gemini`、`copilot`（待开发）

多平台：`--platforms claude-code,cursor`

</details>

## 工作流

`/superharness:go` 驱动完整流程：**访谈 → PRD → 计划 → 隔离（worktree）→ 并行 TDD 实现 → 两轴审查 → QA → 合并**。

<p align="center">
  <img src="./docs/images/superharness-workflow-panorama.svg" alt="Superharness 工作流全景：阶段与角色分工" width="100%" />
</p>

```
/superharness:go "做一个旅行规划应用"

  1. 访谈 ── batch-grill-me 逐轮抛出全部待决问题，直到整个决策面收敛
  2. PRD ── to-prd 把讨论固化为 prd.md + task.json + contract.md，自审后请你签字
  3. 计划 ── writing-plans 产出接缝优先、纵向 TDD 步骤的任务计划（full profile）
  4. 隔离 ── 每个任务一个共享 git worktree，在隔离分支上工作
  5. 实现 ── implement 子代理按波次并行执行就绪任务，每波结束跑 typecheck
  6. 审查 ── 两轴审查：Spec 轴与 Standards 轴的 check 代理必须同时通过
  7. QA ── superharness:qa 统一验证；有浏览器可验证行为的 UI 改动走生成的
     E2E 用例（e2e-gen + e2e-verify）
  8. 合并 ── finishing-a-development-branch 验证后选择 merge / PR / keep / discard
```

你只在访谈和显式批准点参与。小改动甚至不需要这套流程——session-start hook 会把项目规范注入每次会话，修 bug、调配置就是一次普通对话。

### 铁律

Superharness 的核心是一组不可协商的规则，每条都预置了针对 AI 合理化借口的反驳。

| 铁律 | 规则 | 典型借口 / 反驳 |
|-----|------|--------------------------|
| 测试 | 任何 profile 都必须有测试；公共接缝先红后绿 | "太简单不用测" / 简单代码也会坏，测试只要 30 秒 |
| 验证 | 没有新鲜证据不得宣布完成 | "应该能过" / "应该"不是证据，跑命令 |
| 调试 | 未定位根因不得动手修 | "我先改改这里试试" / 盲改浪费时间 |
| 生命周期 | 任务 phase/status 一律走 CLI 状态转换服务 | "我直接改 task.json" / hooks 和代理绝不手改状态 |

### Spec 系统

项目规范是随代码库演进的活文档，不是一次性填完的静态模板。

- **setup-superharness**（代码 → 规范）：扫描项目生态（JS/TS、Python、Java/Kotlin、Swift），识别框架、测试、代码质量与 API 模式，写入 `.superharness/spec/`，再浓缩进 `AGENTS.md` / `CLAUDE.md`。
- **learn**（会话 → 规范）：每次会话的持久经验——纠正、坑、决策——沉淀到 `.superharness/spec/learnings/` 主题 wiki，自动注入后续会话。后台 learn-summarizer 代理自动消化观察记录。
- 只记录事实（"项目在用 zustand"），不发明规则（"必须用 zustand"）。

### Hooks

| Hook | 时机 | 作用 |
|------|------|------|
| SessionStart | 每次 AI 会话开始 | 注入 using-superharness 指南 + spec 摘要 + 未完成任务恢复 |
| UserPromptSubmit | 每次用户输入 | 注入轮次上下文并记录学习观察 |
| Stop | 轮次结束 | 可选 telemetry 同步（默认关闭） |

### QA 与修复循环

`superharness:qa` 是验证的唯一入口。它自动探测生成的 E2E 用例并通过内置 runner（`superharness e2e verify`）执行：启动应用、驱动浏览器代理、产出 `qa-issues.json` 与逐问题证据。`superharness:fix` 读取问题清单、逐个 TDD 修复、再重跑授权过的 QA——直到干净或升级给你。

### 会话恢复

AI 上下文写满或会话断开时，代码是安全的（git worktree），进度是安全的（task.json）。session-start hook 检测未完成任务，AI 会询问继续还是重新开始。

### 可观测性

`trace.jsonl` 在每个关键节点写入结构化事件：

```bash
superharness trace --task {task-id}      # 执行路径摘要
```

可选 telemetry 可在 `.superharness/config.yaml` 打开（`telemetry.enabled: true` 并配置你自己的 `endpoint` / `api_key`）。**默认关闭**，未配置不发送任何数据。

## 项目结构

```
.superharness/
├── using-superharness.md             # 调度协议（session-start hook 注入）
├── config.yaml                       # 项目配置
├── workflow.md                       # 工作流总览（人类可读参考）
├── worktree.yaml                     # Worktree 配置
├── spec/                             # 项目规范（hook 注入 index.md）
│   ├── guides/index.md
│   └── learnings/                    # 自学习主题 wiki
├── tasks/
│   └── {MM}-{DD}-{name}/
│       ├── task.json                 # 状态、阶段、任务项
│       ├── prd.md                    # 需求文档
│       ├── contract.md               # 接口契约
│       └── qa-issues.json            # QA 问题
└── trace.jsonl                       # 执行日志
```

## Skills

| Category | Skill | Purpose |
|----------|-------|---------|
| Core | `using-superharness` | 调度协议（session-start hook 注入） |
| | `setup-superharness` | 扫描代码库生成 spec + AGENTS.md / CLAUDE.md |
| Requirements | `batch-grill-me` | 逐轮收敛整个决策面 |
| | `grill-me` | 每轮 1–2 个焦点问题的访谈引擎 |
| | `to-prd` | 把已收敛的讨论固化为任务产物 |
| Implement | `go` | 主入口：端到端工作流编排 |
| | `writing-plans` | 接缝优先、纵向 TDD 步骤的计划 |
| | `subagent-driven-development` | 并行实现波次 + 两轴审查 |
| | `executing-plans` | 带检查点的内联计划执行 |
| | `test-driven-development` | RED-GREEN-REFACTOR 循环 |
| | `verification-before-completion` | 没有证据不得宣称完成 |
| | `using-git-worktrees` | 隔离开发环境 |
| | `finishing-a-development-branch` | merge / PR / keep / discard |
| | `reopen-task` | 重开已完成任务修交付后 bug |
| Quality | `qa` | 验证唯一入口，有用例时自动跑 E2E |
| | `fix` | 读取 qa-issues.json，TDD 修复，重跑 QA |
| | `e2e-gen` | 门控 + 从 PRD / 计划 / 契约生成 E2E 用例 |
| | `e2e-verify` | 通过 CLI runner + 浏览器代理执行 E2E 用例 |
| | `systematic-debugging` | 先定位根因 |
| | `adversarial-review` | 按需对 PRD / 计划做对抗审查 |
| Delivery | `to-coder` | 面向开发者的效率与焦点报告 |
| | `to-tester` | 面向测试的变更影响交接 |
| Productivity | `learn` | 持久经验沉淀进主题 wiki |
| | `mindmap` | 讨论用 Mermaid 可视化服务 |

## Agents

| Agent | 用途 | 派发方式 |
|-------|---------|----------|
| `implement` | 轻量纵向 TDD 实现单个计划任务 | `Task(subagent_type: "implement")` |
| `check` | 两轴审查（spec 符合性 / 代码规范） | `Task(subagent_type: "check")` |
| `debug` | 根因调试 | `Task(subagent_type: "debug")` |
| `research` | 只读调研 | `Task(subagent_type: "research")` |
| `learn-summarizer` | 后台学习汇总 | learn gate 触发 |
| `adversarial-reviewer` | 对抗式 PRD / 计划审查 | `adversarial-review` 使用 |

## CLI 命令

| 命令 | 用途 |
|---------|---------|
| `superharness init` | 初始化项目。参数：`--platforms <a,b>`、`--template <name>`、`--force` |
| `superharness update` | 先升级全局 CLI，再刷新 skills / agents / hooks，**保留** `.superharness/spec/` 与用户配置 |
| `superharness task` | 任务生命周期：list、transition、item start / finish |
| `superharness trace` | 任务执行路径摘要 |
| `superharness e2e` | E2E 用例工具：parse、calibrate、verify |
| `superharness qa` | qa skill 使用的 QA 编排 |
| `superharness review` | adversarial-review 使用的审查 provider 运行时 |
| `superharness telemetry` | 手动 telemetry 同步（未启用时为 no-op） |

## 多平台支持

一套 skill 源文件，`superharness init` 按平台适配格式与路径。

| 平台 | Skill 目录 | Agent 目录 | Hooks |
|----------|----------------|-----------------|-------|
| Claude Code | `.claude/commands/superharness/` | `.claude/agents/` | `.claude/settings.json` |
| Codex | `.agents/skills/` + `.codex/skills/` | `.agents/` | `.codex/hooks.json` |
| Cursor | `.cursor/skills/` | — | `.cursor/hooks.json` |
| Qoder | `.qoder/skills/` | — | `.qoder/hooks.json` |

Gemini CLI 与 GitHub Copilot 待开发；CLI 保留平台值并输出待实现提示。

## 致谢

Superharness 基于 [Superpowers](https://github.com/obra/superpowers)（MIT）构建，并借鉴了 [Trellis](https://github.com/Mindfold/trellis) 的工作流基础设施。

**继承自 Superpowers**：SKILL.md 格式、铁律（TDD / 验证 / 调试）、访谈 → 计划 → subagent-driven-development 工作流、HARD-GATE、合理化反驳系统、两阶段审查。

**架构差异**：

| 维度 | Superpowers | Superharness |
|-----------|------------|-------------|
| 交付形态 | Claude Code 插件 | npm 包 + CLI，工具无关 |
| 平台 | 以 Claude Code 为主 | 4 个已实现平台统一适配 |
| 任务系统 | — | task.json 生命周期 CLI + trace.jsonl + 会话恢复 |
| QA | — | E2E 生成 + 浏览器代理验证 + TDD 修复循环 |
| 学习 | — | 自动持久学习 wiki，每会话 hook 注入 |

## 技术栈

| 组件 | 技术 |
|-----------|-----------|
| 语言 | TypeScript / Node.js 20+ |
| CLI | commander |
| 构建 | tsup |
| 测试 | vitest |
| Hooks | TS → tsup 编译 → node 执行 |

## License

MIT License
