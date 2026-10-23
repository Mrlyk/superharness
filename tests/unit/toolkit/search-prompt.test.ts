import { stdin, stdout } from "node:process";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { searchCapabilities } from "../../../src/toolkit/search-prompt.js";

const choices = [
	{
		name: "batch-grill-me",
		title: "澄清需求",
		summary: "明确范围与验收要求。",
	},
	{ name: "custom", title: "自定义工具", summary: "查询线上日志和请求详情。" },
];
let restore: (() => void)[];
let output: string[];

function terminalSize(columns: number, rows: number) {
	Object.defineProperty(stdout, "columns", {
		configurable: true,
		value: columns,
	});
	Object.defineProperty(stdout, "rows", { configurable: true, value: rows });
}

beforeEach(() => {
	restore = (
		[
			[stdin, "setRawMode"],
			[stdout, "columns"],
			[stdout, "rows"],
		] as const
	).map(([stream, key]) => {
		const descriptor = Object.getOwnPropertyDescriptor(stream, key);
		return () => {
			if (descriptor) Object.defineProperty(stream, key, descriptor);
			else Reflect.deleteProperty(stream, key);
		};
	});
	Object.defineProperty(stdin, "setRawMode", {
		configurable: true,
		value: vi.fn(),
	});
	terminalSize(80, 24);
	output = [];
	vi.spyOn(stdout, "write").mockImplementation((chunk) => {
		output.push(String(chunk));
		return true;
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	for (const reset of restore) reset();
});

function screen() {
	return stripVTControlCharacters(output.at(-1) ?? "");
}

it("shows compact choices, a separate select-all row and only the focused description", async () => {
	const pending = searchCapabilities(choices);
	try {
		expect(screen()).toContain("全选全部能力 (1/2)");
		expect(screen()).toContain("明确范围与验收要求。");
		expect(screen()).not.toContain("查询线上日志和请求详情。");
		const rows = screen()
			.split("\n")
			.filter(
				(line) =>
					line.includes("(batch-grill-me)") || line.includes("(custom)"),
			);
		expect(rows.map((line) => line.indexOf("["))).toEqual([4, 4]);
		output.length = 0;
		stdin.emit("keypress", "", { name: "down" });
		expect(output).toHaveLength(1);
		expect(screen()).toContain("查询线上日志和请求详情。");
		expect(screen()).not.toContain("明确范围与验收要求。");
	} finally {
		stdin.emit("keypress", "", { name: "c", ctrl: true });
		await pending;
	}
});

it("toggles every choice through the visible all row and prevents empty submission", async () => {
	const pending = searchCapabilities(choices);
	try {
		stdin.emit("keypress", "", { name: "up" });
		stdin.emit("keypress", " ", { name: "space" });
		expect(screen()).toContain("[x] 全选全部能力 (2/2)");
		stdin.emit("keypress", " ", { name: "space" });
		stdin.emit("keypress", "", { name: "return" });
		expect(screen()).toContain("请至少选择一项能力");
		stdin.emit("keypress", " ", { name: "space" });
		stdin.emit("keypress", "", { name: "return" });
		await expect(pending).resolves.toEqual(["batch-grill-me", "custom"]);
		expect(screen()).toContain("已选择 2 项能力");
		expect(screen()).not.toContain("搜索：");
	} finally {
		stdin.emit("keypress", "", { name: "c", ctrl: true });
		await pending;
	}
});

it("searches descriptions and retains selected items hidden by the filter", async () => {
	const pending = searchCapabilities(choices);
	try {
		stdin.emit("keypress", "不存在", {});
		expect(screen()).toContain("无匹配结果");
		stdin.emit("keypress", "", { name: "escape" });
		stdin.emit("keypress", "日志", {});
		expect(screen()).toContain("自定义工具 (custom)");
		stdin.emit("keypress", " ", { name: "space" });
		stdin.emit("keypress", "", { name: "return" });
		await expect(pending).resolves.toEqual(["batch-grill-me", "custom"]);
	} finally {
		stdin.emit("keypress", "", { name: "c", ctrl: true });
		await pending;
	}
});

it("fits a short Chinese terminal and shows where more choices are available", async () => {
	terminalSize(40, 12);
	const pending = searchCapabilities(
		Array.from({ length: 30 }, (_, index) => ({
			name: `tool-${index}`,
			title: `中文能力${index}`,
			summary: "很长的能力说明。".repeat(20),
		})),
	);
	try {
		const lines = screen().trimEnd().split("\n");
		expect(lines.length).toBeLessThanOrEqual(11);
		for (const line of lines) {
			// Independent width bound for this fixture: Chinese and punctuation use two cells.
			const width = Array.from(line).reduce(
				(sum, char) =>
					sum + (/[\u2e80-\u9fff\uff01-\uff60]/u.test(char) ? 2 : 1),
				0,
			);
			expect(width).toBeLessThan(40);
		}
		expect(screen()).toContain("↓ 26 项");
		expect(screen()).not.toContain("很长的能力说明");
		for (let index = 0; index < 29; index++)
			stdin.emit("keypress", "", { name: "down" });
		expect(screen()).toContain("中文能力29");
		expect(screen()).toContain("↑ 26 项");
	} finally {
		stdin.emit("keypress", "", { name: "c", ctrl: true });
		await expect(pending).resolves.toEqual(expect.any(Symbol));
		expect(screen()).toContain("已取消选择能力");
	}
});
