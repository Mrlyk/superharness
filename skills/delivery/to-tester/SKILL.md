---
name: to-tester
description: Generate a tester-facing change-impact handoff from Task-backed
  evidence or the current Git change. Use only after the user explicitly invokes
  this skill.
argument-hint: "[task-id]"
disable-model-invocation: true
activation:
  policy: explicit-only
  reason_codes:
    - tester-handoff
side_effects:
  - filesystem-write
task:
  materialize: optional
requires: []
---

# To Tester

Create a concise Chinese test handoff grounded in either durable task evidence or the current Git change.

## Process

1. Select exactly one non-empty source: schema v3 task evidence or standalone current Git change.
2. For Task-backed mode read optional `plan.md`, verification records, reviews, trace, and the actual Git diff.
3. For standalone mode resolve the base revision (`git merge-base HEAD main` / `git merge-base HEAD master`; select the single existing candidate, or either when both agree, and ask the user when the results differ or neither exists), then the current committed/staged/unstaged change and verification results available in the current session. Filter the selected output file from the Git diff before classifying changes. When every diff is empty, report that no change is available to document and stop.
4. Classify every changed behavior into direct impact, regression surface, focus modules, test scenarios, preparation, verified facts, unverified items, and known risks.
5. Write `.superharness/tasks/{task-id}/to-tester.md` or `.superharness/to-tester.md`, creating its output directory when absent. Read an existing output before replacing it.
6. Re-read the document and confirm all changed testable modules and evidence gaps are represented.

## Synthesize the Handoff

Write in Chinese for a tester who needs scope and risk, not a file-by-file implementation summary.

- Describe the background in business or user terms.
- Split impact into direct behavior changes and regression surfaces.
- Express every impact item as a table row with `模块`, `功能点`, and `描述`. Write each description as `适用场景 + 行为变化`, such as `酒店因私预定场景下不限制城市选择范围`.
- Label every direct impact row and every focus module row with a change type of `新增`, `修改`, or `删除`. Derive the change type from business-visible behavior, never from the Git file status: a new control added to an existing page is `新增`, and a behavior change on an existing control is `修改`. Keep one row per functional point; a module with several changed functional points still occupies several rows, each carrying its own change type. Resolve a functional point that both adds and alters behavior by the precedence `新增 > 修改 > 删除`. Do not add a change type to regression impact or suggested test scenarios, because those rows describe existing behavior rather than this change.
- Express every focus module as a table row with its change type, change, risk, and recommended verification method.
- Express every suggested test scenario as a table row derived from acceptance criteria, changed behavior, boundaries, error paths, and regression surfaces that appear in the evidence.
- Extract environment, account, data, configuration, and feature-switch prerequisites that testers need before execution.
- Separate verified facts, unverified items, and known risks. Use exact commands and concise results from the available verification records.
- State missing evidence as unavailable. Ground every claim in the selected source and Git diff.

## Document Structure

Use this exact structure:

```markdown
# 测试影响范围

> 来源：{任务 {task-id} / 当前 Git 改动}
> 基线：{base branch or commit}
> 当前版本：{HEAD}

## 1. 背景

{说明需求来源、用户问题和本次改动目标。}

## 2. 影响范围

### 直接影响

| 模块 | 变更类型 | 功能点 | 描述 |
|------|----------|--------|------|
| {用户可识别的业务模块或页面} | {新增/修改/删除} | {具体交互、组件、接口或业务能力} | {适用场景 + 行为变化} |

### 回归影响

| 模块 | 功能点 | 描述 |
|------|--------|------|
| {可能受变化链路影响的业务模块或页面} | {需要回归的既有功能点} | {适用场景 + 需要确认的既有行为} |

## 3. 重点关注模块

| 模块 | 变更类型 | 变化点 | 风险点 | 建议验证方式 |
|------|----------|--------|--------|--------------|
| {模块或流程名称} | {新增/修改/删除} | {本次发生了什么变化} | {最可能出错的边界或依赖} | {如何观察并确认该模块行为正确} |

## 4. 建议测试场景

| 优先级 | 场景 | 操作 | 预期 |
|--------|------|------|------|
| {P0/P1/P2} | {场景名称} | {测试操作} | {可观察结果} |

## 5. 测试准备

- 环境：{所需环境；无特殊要求时写“无特殊要求”。}
- 账号与权限：{所需账号、角色或权限；无特殊要求时写“无特殊要求”。}
- 测试数据：{前置数据及构造方式；无特殊要求时写“无特殊要求”。}
- 配置与开关：{配置、灰度或功能开关；无特殊要求时写“无特殊要求”。}

## 6. 已验证项与已知风险

### 已验证项

- `{command}`：{result}（来源：任务目录中的验证记录或当前会话验证结果；无证据时写“当前未提供验证证据”）

### 尚未验证项

- {尚未覆盖的行为或环境。}

### 已知风险

- {review、QA 或 diff 暴露的风险；没有记录时写“当前证据未记录已知风险”。}
```

## Completion Gate

Re-read the generated file and confirm:

- The selected mode and output path follow the Process; Task-backed reports agree with the named task artifacts, and standalone reports cover every committed, staged, and unstaged change in scope.
- The six numbered sections exist once and remain in order.
- Direct impact uses the exact `| 模块 | 变更类型 | 功能点 | 描述 |` table header, and regression impact uses the exact `| 模块 | 功能点 | 描述 |` table header.
- Every impact row names one module and one functional point, and its description states the applicable scenario and behavior change.
- Every direct impact row and every focus module row carries a change type that is exactly `新增`, `修改`, or `删除`.
- Every directly changed testable module appears in the impact scope and focus modules.
- Focus modules use the exact `| 模块 | 变更类型 | 变化点 | 风险点 | 建议验证方式 |` table header, and every row contains all five fields.
- Suggested scenarios use the exact `| 优先级 | 场景 | 操作 | 预期 |` table header, and every row has an observable expected result.
- Test preparation covers environment, account and permissions, test data, configuration, and feature switches.
- Verification, unverified items, and known risks agree with the evidence.
- The file contains no placeholders or unsupported claims.

Report the output path.
