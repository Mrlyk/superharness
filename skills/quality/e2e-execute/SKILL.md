---
name: e2e-execute
description: Use Playwright CLI to verify real frontend pages and generate
  evidence-based test reports. Trigger for frontend page testing or full-stack
  changes that include frontend behavior; backend, CLI and documentation changes
  use their own checks.
activation:
  policy: agent-auto
  reason_codes:
    - frontend-e2e
    - browser-regression
side_effects:
  - filesystem-write
  - network-access
task:
  materialize: optional
requires:
  - playwright-cli
---

# Playwright 测试与报告

使用安装器已准备的 playwright-cli 和浏览器，验证本次需求涉及的真实页面行为。自行从项目指引、启动脚本、路由、调用代码及已有测试发现环境和数据，不加载应用类目知识库，也不要求专有执行器、固定证据协议或独立用例生成 skill。

将本参考所在目录记为 `<reference>`。测试产物写到当前任务独立目录 `<run>`，不要写入技能目录或混入应用源码；沿用项目已有产物目录和忽略约定。按需复用已有用例和数据，只补本次变化涉及的检查。

## 使用已安装的 CLI

先运行 `playwright-cli --help`，具体参数以安装版本的帮助为准。命令不在 PATH 时，使用本技能安装说明中的 SuperHarness helper：`superharness e2e cli -- <参数>`；同目录也有 `playwright-cli` helper。工具缺失时先用 `superharness e2e doctor` 查看实际缺口，不自行下载另一套浏览器或链接不匹配的版本。

每个任务使用独立会话名。下面的 `task`、URL、元素引用和文件路径替换为本次实际值：

```bash
playwright-cli -s=task open http://localhost:3000
playwright-cli -s=task snapshot
playwright-cli -s=task click e5
playwright-cli -s=task fill e8 '实际输入'
playwright-cli -s=task press Enter
playwright-cli -s=task screenshot --filename=<run>/artifacts/result.png
playwright-cli -s=task console
playwright-cli -s=task requests
playwright-cli -s=task request 1
playwright-cli -s=task close
```

元素引用来自最新 snapshot；页面变化后重新获取。名称重复时限定所属区域或使用准确的 Locator，不用 force 点击掩盖遮挡、禁用或尚未打开的前置状态。等待可观察状态，不用固定长时间 sleep。

需要一段连续操作和断言时，使用 `run-code`，示例：

```bash
playwright-cli -s=task run-code 'async page => {
  const button = page.getByRole("button", { name: "保存", exact: true });
  await button.click();
  await page.getByText("保存成功", { exact: true }).waitFor({ state: "visible" });
  return { action: "保存", expected: "显示保存成功", actual: "已显示保存成功", status: "passed" };
}'
```

把实际 CLI 输出保存在 `<run>/artifacts/`。只有命令和页面断言真实成功，才将相应步骤记为通过；超时、异常和缺少结果按原样记录。`run-code` 不使用 import/require；较长脚本使用当前 CLI 支持的 `--filename`。

## 探索与验证

- 先明确本次预期，再从项目确认页面入口、启动命令、端口和必要登录态。沿用已有服务和依赖，不杀无关进程，不对整个项目无边界扫描。
- 数据优先复用项目已有测试环境、fixture 或可用登录态。需要 Mock 时，核对实际请求方法、路径、版本和消费方要求的响应结构；只替换本次必要接口并在报告标明。数据来源或真实写操作范围影响验收时主动澄清，不默认允许生产写入。
- 先打通一个最小完整路径：页面就绪、入口可操作、动作完成、目标结果可观察，再扩展其他分支。不要在初始化失败时批量生成并执行全部用例。
- 验证“不发生某件事”前，先证明触发动作确实成功。弹窗未打开、按钮未点击或历史数据未准备好时，后续空值或无跳转不能判通过。
- 页面状态、实际请求与响应分别取证；HTTP 成功不自动代表应用成功。预期来自需求，不能从实现或 Mock 内容反推出必然通过的断言。
- 失败后检查快照、控制台和对应请求，区分应用问题、脚本问题和环境问题。仅在修正相关原因后复测，保留此前失败记录；不删除失败用例、吞掉错误或无限重试。

## 录屏、请求与报告

在本次操作前开始录屏，结束时正常停止，保留失败操作：

```bash
playwright-cli -s=task video-start <run>/artifacts/case-01.webm
# 执行实际页面操作、断言和必要请求检查
playwright-cli -s=task video-stop
```

请求记录只收集与本次验收有关的应用交互，包含方法、地址、数据来源、状态及实际请求响应。凭据脱敏；无法取得的内容写明未采集，不编造响应。录屏能力不可用时保留截图、命令输出及原因，报告明确证据缺口。

读取 [报告格式与输入](references/cli-report.md)，根据实际执行整理 `<run>/results.json`，然后生成报告：

```bash
node <reference>/scripts/cli-report.mjs <run>/results.json
```

交付 `test-report.html` 和同目录下引用的附件。报告的计数、通过率和耗时由脚本根据执行记录计算；只有全部计划用例实际通过才能称全部通过，阻塞和未执行保留在分母中。报告生成成功不代表测试通过。历史失败报告保留在各自运行目录，不用新报告覆盖。


自测报告必须把关键截图贴进报告：至少覆盖页面全貌、主流程结果、失败/空态和实际验证的响应式宽度，并在截图旁写场景和结论。只给“推荐人工自测”清单不算自测完成。分享在线报告时，图片要内嵌或上传为可访问资源；只有本地相对路径的图片，不能保证评审人能看到。

macOS 沙盒无法启动浏览器时，在沙盒外启动本任务专用实例，再用 `attach --cdp=<endpoint>` 连接；遵循宿主浏览器约定。结束时只关闭本任务创建的会话，连接用户已有浏览器时使用 detach。
