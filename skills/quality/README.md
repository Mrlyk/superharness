# Quality

- `chrome-devtools-debugging`：通过固定版本 Chrome DevTools MCP 获取网络、Cookie、登录跳转和控制台堆栈证据。
- `implementation-review`：保持固定 revision 的需求符合性与代码质量双轴审查；React/TypeScript 变更增加调用链、业务影响和误报过滤。

按需质量能力：


- `systematic-debugging`：失败已观察且根因未知时先建立根因证据。
- `implementation-review`：实现完成后按需运行需求符合性与代码质量双轴审查。
- `adversarial-review`：用户明确请求时运行独立只读审查。

- `e2e-execute`：安装和执行前端 Playwright 测试，生成原始录屏、完整请求响应与标准报告。

- `playwright-cli`：浏览器操作和人工演示录制，安装时准备固定运行依赖。
