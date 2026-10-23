# Superharness 4.0

给 Claude Code、Codex、Cursor 和 Qoder 按需安装工程技能。

[English](README.md) · [npm](https://www.npmjs.com/package/superharness) · [更新记录](CHANGELOG.md) · [MIT License](LICENSE)

Superharness 把需求澄清、实现、测试、审查和交付说明整理成独立技能。你选择需要的能力，宿主 Agent 根据任务调用；项目规范、已确认决定和验证结果作为工作依据。

![Superharness 4.0 架构](docs/images/superharness-architecture.svg)

## 快速开始

需要 Node.js 20+ 和 npm。Git 用于任务证据与 worktree 管理。

```bash
npm install -g superharness
superharness skills add
```

交互选择技能与宿主，默认安装到用户目录。指定参数可以直接安装：

```bash
superharness skills add implement --agent codex --yes
superharness skills add batch-grill-me writing-plans --agent claude-code --yes
superharness skills add e2e-execute --agent codex --project /path/to/project --yes
```

`implement` 自动带上 TDD 和代码审查依赖。E2E 安装会准备锁定版本的 Playwright CLI、Playwright Test、axe 和浏览器；Chrome DevTools 技能会安装对应的公共 npm 工具。其余技能按自身声明准备资源。

重新打开宿主后，用自然语言描述任务，或显式调用 `superharness-<技能名>`。安装目录与主文件由安装器管理；在升级前保存自己对技能的修改。

## 4.0 的变化

- **默认全局安装**：无需初始化每个项目，使用 `--project [path]` 指定项目范围。
- **按需组合能力**：23 个可安装技能，依赖自动解析，更新和卸载按安装清单管理。
- **共享技能目录**：Codex 与 Qoder 共用 `.agents/skills`，卸载一个宿主时保留另一个宿主仍使用的文件。
- **按任务保留证据**：简单改动可直接完成；需要跨会话保存决定时记录 task 和 plan，按实际需要使用 worktree。
- **轻量 E2E**：采用新版 Playwright CLI 操作与报告方式，复用项目测试和 fixture，保留实际截图、录屏、请求响应及失败结果。
- **移除使用上报**：不提供 telemetry、调用采集或后台同步。上下文 Hook 只在本机读取项目规范和技能指引；选择学习技能时，本地学习记录仍由项目管理。

## 安装与维护

| 操作 | 命令 |
| --- | --- |
| 查看可用技能 | `superharness skills list --available` |
| 查看全局已安装技能 | `superharness skills list` |
| 查看项目已安装技能 | `superharness skills list --project /path/to/project` |
| 安装某一分区 | `superharness skills add --category quality --agent codex --yes` |
| 用当前 CLI 更新全局技能 | `superharness skills update --yes` |
| 升级 CLI 并刷新全局技能 | `superharness update --yes` |
| 升级 CLI 并刷新项目 | `superharness update --project /path/to/project --yes` |
| 卸载一个技能 | `superharness skills remove batch-grill-me --agent codex` |

可用分区：`core`、`requirements`、`implement`、`quality`、`delivery`、`productivity`。

全局 `skills add` 会替换本次选择的同名技能，包括手工修改的副本；项目安装、`skills update` 和卸载遇到未登记或被修改的技能时会保留文件并报出冲突。更新只刷新已安装技能；新依赖需要通过 `skills add <主技能>` 补装。

### 从旧项目安装迁移

4.0 不再公开 `init` 命令。已有 2.x 项目先升级 CLI，再显式更新项目，保留规范、任务和用户配置；未结束的旧任务会要求确认迁移。

```bash
npm install -g superharness@latest
superharness update --project /path/to/project
superharness skills migrate --project /path/to/project --dry-run
superharness skills migrate --project /path/to/project
```

迁移会先安装并验证全局替代，再清理已登记的项目技能与托管 Hook。手工修改、未登记文件和自定义 Hook 不会被当成可删除内容。历史任务证据继续留在项目中。

## 工程能力

| 用途 | 技能 |
| --- | --- |
| 需求与方案 | `batch-grill-me`、`writing-plans`、`tech-spec-html` |
| 编码与隔离 | `implement`、`test-driven-development`、`using-worktrees` |
| 审查与排障 | `implementation-review`、`adversarial-review`、`systematic-debugging`、`chrome-devtools-debugging` |
| 页面与组件验证 | `e2e-execute`、`playwright-cli`、`browser-qa`、`click-path-audit`、`react-testing` |
| 解释与交付 | `show-me-the-code`、`draw-tech-svg`、`to-coder`、`to-tester`、`writing-self-test` |
| 项目与续接 | `setup-superharness`、`learn`、`new-context` |

![按需执行与验证](docs/images/superharness-workflow.svg)

技能声明各自的触发方式。自动匹配会先检查适用条件；显式技能由用户要求后调用。安装依赖不等于已经执行，报告生成也不等于验证通过。

## Playwright 页面测试

E2E 仅用于真实前端页面或涉及前端行为的全栈改动。CLI、库与后端项目使用各自的命令、接口或集成测试。

```bash
superharness skills add e2e-execute --agent codex --yes
superharness e2e doctor
superharness e2e cli -- -s=example open http://localhost:3000
superharness e2e cli -- -s=example snapshot
superharness e2e cli -- -s=example close
superharness e2e report /path/to/run/results.json
```

用最新页面快照定位元素，执行操作与断言，保存实际命令输出。根据[输入格式](skills/quality/e2e-execute/references/cli-report.md)整理结果，报告生成器计算通过、失败、阻塞与未执行数量，交付 HTML 及附件。退出码 `0` 表示全部记录通过，`1` 表示存在失败、阻塞或未执行，`2` 表示输入或生成错误。生成器整理已有记录，不代替浏览器执行。

不要求专有执行器、源码指纹、冻结清单或业务知识库。Mock 使用当前项目的 fixture，并在报告中说明数据边界。

## 宿主目录

| 宿主 | 全局技能目录 | 项目技能目录 |
| --- | --- | --- |
| Claude Code | `~/.claude/skills/superharness-*` | `.claude/skills/superharness-*` |
| Codex | `~/.agents/skills/superharness-*` | `.agents/skills/superharness-*` |
| Qoder | `~/.agents/skills/superharness-*` | `.agents/skills/superharness-*` |
| Cursor | `~/.cursor/skills/superharness-*` | `.cursor/skills/superharness-*` |

安装器在宿主原生配置中登记本地上下文 Hook 与所需 Agent。旧 Runtime 项目继续兼容原目录，`skills migrate` 可将其迁移到全局安装。

## 开发与验证

```bash
npm ci
npm run build
npm run typecheck
npm run lint
npm run check:skills
npm test
npm run check:public
```

技能源码按六个分区维护，测试统一放在 `tests/`。`check:public` 检查实际 npm 分发清单，阻止内部地址、私有包依赖、上报模块和测试文件进入发布包。发布前执行相同检查；最终发布的包仍需通过独立安装验证。
