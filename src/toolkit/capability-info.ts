/** 面向安装者的能力名称与用途；技能依赖仍由各 SKILL.md 的 requires 声明。 */
const labels: Record<string, readonly [string, string]> = {
	"adversarial-review": [
		"独立对抗审查",
		"从独立视角检查方案、任务依据和代码改动。",
	],
	"batch-grill-me": [
		"澄清需求",
		"只追问影响范围、契约或验收的未决问题，按需深入访谈。",
	],
	"chrome-devtools-debugging": [
		"排查浏览器网络与登录",
		"用 Chrome DevTools 读取失败请求、Cookie、重定向和控制台堆栈证据。",
	],
	"tech-spec-html": [
		"生成技术方案",
		"把需求与代码整理为可交互、离线阅读的单文件 HTML 技术方案。",
	],
	"draw-tech-svg": [
		"绘制技术图",
		"绘制技术方案中的 SVG 架构图、流程图、泳道图和 ER 图，按需导出动图。",
	],
	implement: ["实现需求", "根据需求完成开发、测试与审查。"],
	"implementation-review": [
		"审查代码改动",
		"检查需求是否满足，以及代码质量是否可靠。",
	],
	learn: ["沉淀项目经验", "核实并保存项目约定和已验证的经验。"],
	"new-context": [
		"在新上下文执行",
		"用四项精简交接启动新会话或 agent，执行并验证交付。",
	],
	"setup-superharness": [
		"整理项目规范",
		"读取项目约定，生成或更新工程规范与指引。",
	],
	"show-me-the-code": ["看懂代码变化", "用图解说明代码改动及其影响。"],
	"systematic-debugging": [
		"定位问题根因",
		"沿证据定位异常原因，再验证修复结果。",
	],
	"test-driven-development": [
		"测试驱动开发",
		"先写预期行为测试，再实现功能，按 TDD 验证结果。",
	],
	"to-coder": ["开发交接", "整理实现方案、关键改动与接手所需的说明。"],
	"to-tester": ["测试交接", "梳理改动影响、验证重点与测试关注点。"],
	"writing-self-test": [
		"编写自测文档",
		"整理五章功能回归记录，已有合格 E2E 证据才回填结果。",
	],
	"using-worktrees": [
		"隔离并行工作",
		"为有写入冲突的并行工作创建独立检出目录。",
	],
	"writing-plans": ["记录实施方案", "保存已确认的决策、实施计划和验收依据。"],
};

export function capabilityInfo(input: { name: string; description: string }) {
	const [title, summary] = labels[input.name] ?? [
		input.name,
		input.description,
	];
	return { title, summary };
}
