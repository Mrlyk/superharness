import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function read(path: string): string {
	return readFileSync(join(process.cwd(), path), "utf8");
}

describe("ECC integration capabilities", () => {
	it("pins the official Chrome DevTools package and runtime boundary", () => {
		const catalog = JSON.parse(read("scripts/cli-dependencies.json"));
		const tool = catalog.find(
			(item: { id: string }) => item.id === "chrome-devtools-mcp",
		);
		expect(tool).toMatchObject({
			package: "chrome-devtools-mcp",
			version: "1.9.0",
			exact: true,
			minimumNode: "20.19.0",
			mcp: {
				args: ["--no-performance-crux", "--no-usage-statistics"],
				startupTimeoutSec: 120,
			},
		});
	});
	it("keeps React and TypeScript review inside the existing code-quality axis", () => {
		const skill = read("skills/quality/implementation-review/SKILL.md");
		const reference = read(
			"skills/quality/implementation-review/references/react-typescript.md",
		);
		expect(skill).toContain("requirements compliance");
		expect(skill).toContain("code quality");
		expect(skill).toContain("fixed base");
		expect(skill).toContain("react-typescript.md");
		expect(skill).toContain("click-path-audit");
		expect(reference).toContain("触发条件");
		expect(reference).toContain("实际调用路径");
		expect(reference).toContain("业务影响");
		expect(reference).toContain("调用方保护");
		expect(reference).toContain("合法状态写法");
		expect(reference).toContain("零发现");
	});

	it("provides a focused Chrome DevTools troubleshooting capability", () => {
		const skill = read("skills/quality/chrome-devtools-debugging/SKILL.md");
		expect(skill).toContain("- chrome-devtools-mcp");
		expect(skill).toContain("list_network_requests");
		expect(skill).toContain("get_network_request");
		expect(skill).toContain("list_console_messages");
		expect(skill).toContain("Cookie");
		expect(skill).toContain("登录重定向");
		expect(skill).toContain("应用接口");
		expect(skill).toContain("traceId");
		expect(skill).toContain("性能");
		expect(skill).toContain("内存");
		expect(skill).toContain("不保存");
	});

	it("discovers module-scoped exemplars into the existing spec", () => {
		const skill = read("skills/core/setup-superharness/SKILL.md");
		const reference = read("skills/core/setup-superharness/reference/js-ts.md");
		expect(skill).toContain("Golden Files");
		expect(skill).toContain("反例");
		expect(skill).toContain("适用边界");
		expect(skill).toContain("existing `.superharness/spec/`");
		expect(skill).toContain("do not create `.ai-style-rules.md`");
		expect(skill).toContain("implementation-review");
		expect(reference).toContain("Ice");
		expect(reference).toContain("Umi");
		expect(reference).toContain("Rax");
		expect(reference).toContain("React");
		expect(reference).toContain("Vue2/Vuex");
		expect(reference).toContain("请求封装");
		expect(reference).toContain("状态库");
		expect(reference).toContain("错误处理");
	});
});
