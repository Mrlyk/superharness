# Task Evidence Contract

Use the Brief for every Task-backed task. Add the technical plan only for Planned Task-backed work.

## Brief

```markdown
# {title}

## 任务定义

### 目标
### 用户澄清
### 范围与非目标

#### 范围
#### 非目标

### 验收条件

## 风险、影响与验证

| 对象或场景 | 风险与影响 | 验证方式 | 通过标准 |
| --- | --- | --- | --- |
| {module or scenario} | {risk or impact} | {command or check} | {observable result} |
```

Omit `用户澄清` when the conversation added no durable clarification. Every Brief states the goal, deliberate scope, non-goals, observable acceptance, and enough verification for later review.

## Planned extension

Insert this section before `风险、影响与验证`:

````markdown
## 技术方案

### 方案摘要

{short implementation strategy and important compatibility boundary}

Use an architecture or sequence diagram only for complex cross-module work:

```mermaid
flowchart LR
    A[Caller] --> B[Public seam]
    B --> C[Changed module]
```

### 改动文件

| 操作 | 文件 | 修改内容 |
| --- | --- | --- |
| 修改 | `{exact path}` | `{behavior change}` |

### 行为切片

#### Task N: {name}

**Outcome**

{scenario and input produce an observable result}

**Files**

- `{exact path}` — {required change}

**Public Seam**

- {confirmed function, type, command, event, or UI boundary}

**Verification**

- Mode: `tested` or `verified`
- Gate: `{exact command or acceptance check}`
- Expected: `{observable passing result}`
- When TDD applies:
  - RED: `{command}` fails because `{missing behavior}`
  - GREEN: after `{minimum implementation}`, `{command}` passes
````

Each slice is one coherent outcome. `Outcome` carries the scenario, input, and observable result; `Files` lists only paths that need work; `Public Seam` names the caller-visible boundary; `Verification` binds the exact gate.

Add RED/GREEN only when the slice has an independent expectation, meaningful error space, and a failure visible at a stable public seam.
