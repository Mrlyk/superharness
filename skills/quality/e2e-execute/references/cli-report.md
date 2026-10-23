# 轻量测试报告

报告固定五章：背景、影响范围、自测内容、发布计划、回滚方案。自测表格固定五列：功能点、验证点、验证内容、自测录屏、结果。正文 15px，提供每例一个请求/响应入口。

把本轮实际记录保存为 `results.json`，与 `artifacts/` 放在同一运行目录。脚本默认在该目录生成 `test-report.html`，按用例唯一 ID 统计结果。每一步写实际操作、预期、观察值及 `passed`、`failed`、`blocked` 或 `not-run`；不要把计划写成执行记录。

```json
{
  "title": "功能回归测试",
  "source": "已确认需求的链接或说明",
  "environment": { "url": "http://localhost:3000", "dataMode": "mock", "details": "本地页面与项目 fixture" },
  "revision": { "branch": "当前分支", "commit": "实际测试的提交" },
  "startedAt": "2026-10-16T01:00:00.000Z",
  "finishedAt": "2026-10-16T01:01:00.000Z",
  "background": "本次验证的需求背景",
  "impacts": [{ "before": "修改前行为", "after": "修改后行为", "regression": "相关回归范围" }],
  "release": "尚未安排",
  "rollback": "沿用项目回滚方式，具体版本待确认",
  "limitations": ["真实后端未验证"],
  "cases": [{
    "id": "case-01",
    "module": "当前模块",
    "page": "实际页面",
    "feature": "保存设置",
    "check": "成功保存后显示提示",
    "steps": [{ "action": "点击保存", "expected": "显示保存成功", "actual": "实际页面显示保存成功", "status": "passed" }],
    "video": "artifacts/case-01.webm",
    "screenshots": ["artifacts/case-01.png"],
    "evidence": ["artifacts/case-01-command.json", "artifacts/case-01.png"],
    "requests": [{ "method": "POST", "url": "http://localhost:3000/api/settings", "mode": "mock", "request": { "name": "example" }, "response": { "status": 200, "body": { "success": true } } }]
  }]
}
```

示例只说明格式，所有内容由本次实际需求、代码及 CLI 回执替换。`startedAt` 在本轮测试准备开始时读取系统时间，`finishedAt` 在完成操作和记录后读取；不得估算或复用示例时间。缺少有效时间时报告显示未记录。

“自测录屏 / 截图”列优先显示 `video`；没有录屏时显示 `screenshots` 里的缩略图。点击缩略图会在当前页面打开 `:target` 大图层，不跳新页面，也不依赖本地文件链接。大图层提供纯 CSS 的“适应 / 2x / 3x”缩放，用 radio 和兄弟选择器切换，不使用脚本，避免在线文档过滤 `onclick`/`<script>` 后失效。在线文档无法运行 JS，因此不能实现图片级双指捏合；报告开启浏览器原生 `touch-action:pinch-zoom` 并保留“原图”入口，需要系统手势缩放时打开原图页。只把截图放进 `evidence` 不会出现在这一列。每张截图应能对应本用例的操作和结论，不能只放一张与用例无关的总览图。分享在线报告时确保所有附件地址可访问；本地交付时一起提供附件目录。

用例只要有失败步骤就判失败；有阻塞或未执行步骤时不能判通过。没有步骤的计划用例计未执行。空用例列表或重复 ID 会报输入错误。成功步骤必须包含实际观察值，前置失败不能由后面的观察抵消。

录屏、截图和原始 CLI 回执使用运行目录内的相对文件路径。缺失附件会在报告中标明；请求未采集就省略 `requests`，确认本例没有应用调用才填写空数组。各请求的 `mode` 记录实际 Mock/真实来源，不能仅用环境配置推断。生成器脱敏常见认证头和凭据字段，包括 JSON 字符串中的字段；分享前仍需检查报告和原始附件。

```bash
node <reference>/scripts/cli-report.mjs <run>/results.json
```

退出码：`0` 全部用例通过；`1` 已生成报告，但存在失败、阻塞或未执行；`2` 输入或报告生成错误。脚本只整理已有执行记录，不运行页面，也不能替 Agent 确认记录真实性。

交付 HTML 与其引用的附件目录。未发布、未回读的在线地址不能填成报告链接，历史失败运行保留在原目录。
