import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type CursorHookEntry,
	type HookEntry,
	mergeCursorHookConfig,
	mergeHookConfig,
	removeHookCommands,
} from "../../../src/utils/hooks.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function upsEntry(): HookEntry[] {
	return [
		{
			hooks: [
				{
					type: "command",
					command: "node .claude/hooks/user-prompt-submit.js",
					timeout: 10,
				},
			],
		},
	];
}

function readHooks(configPath: string): Record<string, HookEntry[]> {
	return JSON.parse(readFileSync(configPath, "utf-8")).hooks;
}

describe("mergeHookConfig", () => {
	it("writes entries on a fresh install", () => {
		const configPath = join(makeTempDir(), "settings.json");
		mergeHookConfig(configPath, { UserPromptSubmit: upsEntry() });
		const hooks = readHooks(configPath);
		expect(hooks.UserPromptSubmit).toHaveLength(1);
		expect(hooks.UserPromptSubmit[0].hooks[0].command).toBe(
			"node .claude/hooks/user-prompt-submit.js",
		);
	});

	it("is idempotent: running twice keeps a single entry", () => {
		const configPath = join(makeTempDir(), "settings.json");
		mergeHookConfig(configPath, { UserPromptSubmit: upsEntry() });
		mergeHookConfig(configPath, { UserPromptSubmit: upsEntry() });
		expect(readHooks(configPath).UserPromptSubmit).toHaveLength(1);
	});

	it("preserves a user-owned hook on the same event and appends ours", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					UserPromptSubmit: [
						{ hooks: [{ type: "command", command: "node my-own-hook.js" }] },
					],
				},
			}),
		);
		mergeHookConfig(configPath, { UserPromptSubmit: upsEntry() });
		const entries = readHooks(configPath).UserPromptSubmit;
		expect(entries).toHaveLength(2);
		expect(entries[0].hooks[0].command).toBe("node my-own-hook.js");
		expect(entries[1].hooks[0].command).toBe(
			"node .claude/hooks/user-prompt-submit.js",
		);
	});

	it("does not skip installation when another superharness script sits on the same event", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					UserPromptSubmit: [
						{
							hooks: [
								{
									type: "command",
									command: "node .claude/hooks/pre-tool-use.js",
								},
							],
						},
					],
				},
			}),
		);
		mergeHookConfig(configPath, { UserPromptSubmit: upsEntry() });
		const commands = readHooks(configPath).UserPromptSubmit.flatMap((e) =>
			e.hooks.map((h) => h.command),
		);
		expect(commands).toContain("node .claude/hooks/user-prompt-submit.js");
		expect(commands).toContain("node .claude/hooks/pre-tool-use.js");
	});

	it("does not throw on existing entries missing the command field", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: { UserPromptSubmit: [{ hooks: [{ type: "command" }] }] },
			}),
		);
		expect(() =>
			mergeHookConfig(configPath, { UserPromptSubmit: upsEntry() }),
		).not.toThrow();
		const commands = readHooks(configPath).UserPromptSubmit.flatMap((e) =>
			e.hooks.map((h) => h.command),
		);
		expect(commands).toContain("node .claude/hooks/user-prompt-submit.js");
	});

	it("replaces an existing entry in place when the matcher is upgraded (legacy -> new)", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SubagentStop: [
						{
							matcher: "check",
							hooks: [
								{
									type: "command",
									command: "node .claude/hooks/subagent-stop.js",
									timeout: 10,
								},
							],
						},
					],
				},
			}),
		);
		const newEntries: HookEntry[] = [
			{
				matcher: "check|task-reviewer",
				hooks: [
					{
						type: "command",
						command: "node .claude/hooks/subagent-stop.js",
						timeout: 10,
					},
				],
			},
		];

		mergeHookConfig(configPath, { SubagentStop: newEntries });

		const entries = readHooks(configPath).SubagentStop;
		expect(entries).toHaveLength(1);
		expect(entries[0].matcher).toBe("check|task-reviewer");
	});

	it("preserves a user-owned entry while replacing our own entry in place", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SubagentStop: [
						{
							matcher: "check",
							hooks: [
								{
									type: "command",
									command: "node .claude/hooks/subagent-stop.js",
									timeout: 10,
								},
							],
						},
						{
							matcher: "my-own-agent",
							hooks: [{ type: "command", command: "node my-own-hook.js" }],
						},
					],
				},
			}),
		);
		const newEntries: HookEntry[] = [
			{
				matcher: "check|task-reviewer",
				hooks: [
					{
						type: "command",
						command: "node .claude/hooks/subagent-stop.js",
						timeout: 10,
					},
				],
			},
		];

		mergeHookConfig(configPath, { SubagentStop: newEntries });

		const entries = readHooks(configPath).SubagentStop;
		expect(entries).toHaveLength(2);
		expect(entries.some((e) => e.matcher === "my-own-agent")).toBe(true);
		expect(entries.some((e) => e.matcher === "check|task-reviewer")).toBe(true);
	});

	it("is idempotent across repeated in-place updates", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SubagentStop: [
						{
							matcher: "check",
							hooks: [
								{
									type: "command",
									command: "node .claude/hooks/subagent-stop.js",
									timeout: 10,
								},
							],
						},
					],
				},
			}),
		);
		const newEntries: HookEntry[] = [
			{
				matcher: "check|task-reviewer",
				hooks: [
					{
						type: "command",
						command: "node .claude/hooks/subagent-stop.js",
						timeout: 10,
					},
				],
			},
		];

		mergeHookConfig(configPath, { SubagentStop: newEntries });
		const afterFirst = readHooks(configPath).SubagentStop;
		mergeHookConfig(configPath, { SubagentStop: newEntries });
		const afterSecond = readHooks(configPath).SubagentStop;

		expect(afterSecond).toHaveLength(1);
		expect(afterSecond).toEqual(afterFirst);
	});

	it("skips the event and warns when a legacy-path chained entry references the same script file as the new command", () => {
		const configPath = join(makeTempDir(), "settings.json");
		const chainedLegacy =
			"node .claude/hooks/session-start.js && node my-hook.js";
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SessionStart: [
						{
							matcher: "startup",
							hooks: [{ type: "command", command: chainedLegacy }],
						},
					],
				},
			}),
		);
		const newEntries: HookEntry[] = [
			{
				matcher: "startup|resume|clear|compact",
				hooks: [
					{
						type: "command",
						command:
							'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/session-start.js"',
						timeout: 10,
					},
				],
			},
		];
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		mergeHookConfig(configPath, { SessionStart: newEntries });

		const entries = readHooks(configPath).SessionStart;
		// 命令全串因路径迁移已不同，但引用的是同一脚本文件：
		// 不得追加新条目（否则 session-start 每次触发执行两次）
		expect(entries).toHaveLength(1);
		expect(entries[0].hooks[0].command).toBe(chainedLegacy);
		const output = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
		expect(output).toMatch(/自定义 superharness hook 条目/);
		logSpy.mockRestore();
	});

	it("skips the whole event and warns when a chained (customized) entry contains our script", () => {
		const configPath = join(makeTempDir(), "settings.json");
		const chainedCommand =
			"node .claude/hooks/subagent-stop.js && node custom.js";
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SubagentStop: [
						{
							matcher: "check",
							hooks: [{ type: "command", command: chainedCommand }],
						},
					],
				},
			}),
		);
		const newEntries: HookEntry[] = [
			{
				matcher: "check|task-reviewer",
				hooks: [
					{
						type: "command",
						command: "node .claude/hooks/subagent-stop.js",
						timeout: 10,
					},
				],
			},
		];
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		mergeHookConfig(configPath, { SubagentStop: newEntries });

		const entries = readHooks(configPath).SubagentStop;
		// 链式改造条目原样保留，且不追加我们的新条目（防双重执行）
		expect(entries).toHaveLength(1);
		expect(entries[0].matcher).toBe("check");
		expect(entries[0].hooks[0].command).toBe(chainedCommand);
		const output = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
		expect(output).toMatch(/自定义 superharness hook 条目/);
		logSpy.mockRestore();
	});
});

describe("removeHookCommands", () => {
	const managed = new Set([
		"node .claude/hooks/session-start.js",
		"node .claude/hooks/pre-tool-use.js",
	]);

	it("removes managed commands even when a sibling entry lacks a hooks array", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SessionStart: [
						{ matcher: "broken-user-entry" },
						{
							hooks: [
								{
									type: "command",
									command: "node .claude/hooks/session-start.js",
								},
							],
						},
					],
				},
			}),
		);

		removeHookCommands(configPath, managed);

		const entries = readHooks(configPath).SessionStart;
		// 结构异常的用户条目原样保留，托管命令条目被移除
		expect(entries).toHaveLength(1);
		expect(entries[0].matcher).toBe("broken-user-entry");
	});

	it("keeps chained custom commands that embed a managed script", () => {
		const configPath = join(makeTempDir(), "settings.json");
		const chained = "node .claude/hooks/session-start.js && node my-hook.js";
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SessionStart: [{ hooks: [{ type: "command", command: chained }] }],
				},
			}),
		);

		removeHookCommands(configPath, managed);

		const entries = readHooks(configPath).SessionStart;
		expect(entries).toHaveLength(1);
		expect(entries[0].hooks[0].command).toBe(chained);
	});

	it("deletes the event key when it only contained managed commands", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					PreToolUse: [
						{
							matcher: "Task",
							hooks: [
								{
									type: "command",
									command: "node .claude/hooks/pre-tool-use.js",
								},
							],
						},
					],
					UserPromptSubmit: [
						{ hooks: [{ type: "command", command: "node my-own-hook.js" }] },
					],
				},
			}),
		);

		removeHookCommands(configPath, managed);

		const hooks = readHooks(configPath);
		expect(hooks.PreToolUse).toBeUndefined();
		expect(hooks.UserPromptSubmit).toHaveLength(1);
	});

	it("does not throw when an event value is not an array", () => {
		const configPath = join(makeTempDir(), "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({ hooks: { SessionStart: { bad: true } } }),
		);

		expect(() => removeHookCommands(configPath, managed)).not.toThrow();
	});
});

function readCursorHooks(
	configPath: string,
): Record<string, CursorHookEntry[]> {
	return JSON.parse(readFileSync(configPath, "utf-8")).hooks;
}

describe("mergeCursorHookConfig", () => {
	it("writes flat entries with version:1 on a fresh install", () => {
		const configPath = join(makeTempDir(), "hooks.json");
		mergeCursorHookConfig(configPath, {
			sessionStart: [
				{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
			],
		});
		const config = JSON.parse(readFileSync(configPath, "utf-8"));
		expect(config.version).toBe(1);
		expect(config.hooks.sessionStart).toEqual([
			{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
		]);
	});

	it("preserves a user-owned entry on the same event and other events", () => {
		const configPath = join(makeTempDir(), "hooks.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				version: 1,
				hooks: {
					sessionStart: [{ command: "./my-hook.sh" }],
					beforeShellExecution: [{ command: "./guard.sh" }],
				},
			}),
		);
		mergeCursorHookConfig(configPath, {
			sessionStart: [
				{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
			],
		});
		const hooks = readCursorHooks(configPath);
		expect(hooks.sessionStart).toEqual([
			{ command: "./my-hook.sh" },
			{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
		]);
		expect(hooks.beforeShellExecution).toEqual([{ command: "./guard.sh" }]);
	});

	it("replaces an exact-match managed entry in place when timeout changes", () => {
		const configPath = join(makeTempDir(), "hooks.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				version: 1,
				hooks: {
					sessionStart: [
						{ command: "node .cursor/hooks/session-start.js", timeout: 5 },
					],
				},
			}),
		);
		mergeCursorHookConfig(configPath, {
			sessionStart: [
				{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
			],
		});
		const hooks = readCursorHooks(configPath);
		expect(hooks.sessionStart).toEqual([
			{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
		]);
	});

	it("skips the whole event and warns when a chained entry references the managed script", () => {
		const configPath = join(makeTempDir(), "hooks.json");
		const chained = "node .cursor/hooks/session-start.js && ./after.sh";
		writeFileSync(
			configPath,
			JSON.stringify({
				version: 1,
				hooks: { sessionStart: [{ command: chained }] },
			}),
		);
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		mergeCursorHookConfig(configPath, {
			sessionStart: [
				{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
			],
		});

		const hooks = readCursorHooks(configPath);
		expect(hooks.sessionStart).toEqual([{ command: chained }]);
		const output = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
		expect(output).toMatch(/自定义 superharness hook 条目/);
		logSpy.mockRestore();
	});
});
