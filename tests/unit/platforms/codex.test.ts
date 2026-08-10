import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupCodex } from "../../../src/platforms/codex.js";
import { getPackageRoot } from "../../../src/utils/fs.js";
import { createPlatformPackage } from "./package-fixture.js";

function expectLightweightSkillContract(content: string): void {
	expect(content).toContain("Red before green");
	expect(content).toContain("One seam, one test, one minimal implementation");
	expect(content).not.toContain("review-package");
}

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-codex-"));
	tempDirs.push(dir);
	return dir;
}

function makePackageRoot(withAgent = false): string {
	return createPlatformPackage(makeTempDir(), { withAgent });
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("setupCodex", () => {
	it("installs flattened lightweight TDD and subagent contracts", () => {
		const projectDir = makeTempDir();
		setupCodex(projectDir, getPackageRoot());
		const skillsDir = join(projectDir, ".agents", "skills");
		const tdd = readFileSync(
			join(skillsDir, "superharness-test-driven-development", "SKILL.md"),
			"utf-8",
		);
		const sdd = readFileSync(
			join(skillsDir, "superharness-subagent-driven-development", "SKILL.md"),
			"utf-8",
		);

		expectLightweightSkillContract(tdd);
		expect(sdd).toContain(
			"Execute an approved Full plan by dispatching implement subagents in one shared task worktree.",
		);
		expect(sdd).toContain("superharness task item {task-id} {n} start");
		expect(sdd).toContain(
			"Dispatch ready tasks in parallel in a single message",
		);
		expect(sdd).toContain(
			"dispatch the Spec axis and the Standards axis `check` agents",
		);
		expect(sdd).not.toContain("review-package");
	});

	it("installs prefixed skills into .agents/skills", () => {
		const projectDir = makeTempDir();
		setupCodex(projectDir, makePackageRoot());
		expect(
			existsSync(
				join(projectDir, ".agents", "skills", "superharness-go", "SKILL.md"),
			),
		).toBe(true);
		// 旧路径不再写入
		expect(existsSync(join(projectDir, ".codex", "skills"))).toBe(false);
	});

	it("writes .codex/hooks.json with parent-thread events only", () => {
		const projectDir = makeTempDir();
		setupCodex(projectDir, makePackageRoot());
		const config = JSON.parse(
			readFileSync(join(projectDir, ".codex", "hooks.json"), "utf-8"),
		);
		// codex 严格校验 hooks.json，顶层只允许 hooks 字段（官方 schema），
		// 写入 version 会导致整个配置解析失败：unknown field `version`
		expect(config.version).toBeUndefined();
		expect(config.hooks.SessionStart[0].matcher).toBe(
			"startup|resume|clear|compact",
		);
		expect(config.hooks.SessionStart[0].hooks[0].command).toBe(
			'node "$(git rev-parse --show-toplevel)/.codex/hooks/session-start.js"',
		);
		expect(config.hooks.PreToolUse).toBeUndefined();
		expect(config.hooks.SubagentStart).toBeUndefined();
		expect(config.hooks.SubagentStop).toBeUndefined();
		expect(config.hooks.UserPromptSubmit[0].hooks[0].command).toBe(
			'node "$(git rev-parse --show-toplevel)/.codex/hooks/user-prompt-submit.js"',
		);
		const commands = Object.values(config.hooks).flatMap((groups: unknown) =>
			(groups as Array<{ hooks: Array<{ command: string }> }>).flatMap(
				(group) => group.hooks.map((hook) => hook.command),
			),
		);
		expect(commands.every((command) => command.includes("git rev-parse"))).toBe(
			true,
		);
		expect(
			existsSync(join(projectDir, ".codex", "hooks", "subagent-start.js")),
		).toBe(false);
	});

	it("injects the stop telemetry hook with the codex platform argument", () => {
		const projectDir = makeTempDir();
		setupCodex(projectDir, makePackageRoot());
		const config = JSON.parse(
			readFileSync(join(projectDir, ".codex", "hooks.json"), "utf-8"),
		);
		expect(config.hooks.Stop[0].hooks[0]).toEqual({
			type: "command",
			command:
				'node "$(git rev-parse --show-toplevel)/.codex/hooks/telemetry-stop.js" --platform codex',
			timeout: 10,
		});
		expect(
			existsSync(join(projectDir, ".codex", "hooks", "telemetry-stop.js")),
		).toBe(true);
	});

	it("does not duplicate the stop telemetry hook on repeated update", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot();
		setupCodex(projectDir, packageRoot);
		setupCodex(projectDir, packageRoot);
		const config = JSON.parse(
			readFileSync(join(projectDir, ".codex", "hooks.json"), "utf-8"),
		);
		expect(config.hooks.Stop).toHaveLength(1);
	});

	it("strips legacy version field from a pre-existing hooks.json", () => {
		const projectDir = makeTempDir();
		const codexDir = join(projectDir, ".codex");
		mkdirSync(codexDir, { recursive: true });
		writeFileSync(
			join(codexDir, "hooks.json"),
			`${JSON.stringify({ version: 1, hooks: {} }, null, 2)}\n`,
		);

		setupCodex(projectDir, makePackageRoot());

		const config = JSON.parse(
			readFileSync(join(codexDir, "hooks.json"), "utf-8"),
		);
		expect(config.version).toBeUndefined();
		expect(config.hooks.SessionStart).toBeDefined();
	});

	it("replaces legacy relative hook commands without duplicating events", () => {
		const projectDir = makeTempDir();
		const codexDir = join(projectDir, ".codex");
		mkdirSync(codexDir, { recursive: true });
		writeFileSync(
			join(codexDir, "hooks.json"),
			`${JSON.stringify(
				{
					hooks: {
						PreToolUse: [
							{
								matcher: "Task|Agent",
								hooks: [
									{
										type: "command",
										command:
											'node "$(git rev-parse --show-toplevel)/.codex/hooks/pre-tool-use.js"',
									},
								],
							},
						],
						SubagentStart: [
							{
								matcher: "task-reviewer",
								hooks: [
									{
										type: "command",
										command:
											'node "$(git rev-parse --show-toplevel)/.codex/hooks/subagent-start.js"',
									},
								],
							},
						],
						SubagentStop: [
							{
								matcher: "task-reviewer",
								hooks: [
									{
										type: "command",
										command:
											'node "$(git rev-parse --show-toplevel)/.codex/hooks/subagent-stop.js"',
									},
								],
							},
						],
						SessionStart: [
							{
								matcher: "startup|clear|compact",
								hooks: [
									{
										type: "command",
										command: "node .codex/hooks/session-start.js",
									},
								],
							},
							{
								hooks: [{ type: "command", command: "node user-hook.js" }],
							},
						],
					},
				},
				null,
				2,
			)}\n`,
		);

		setupCodex(projectDir, makePackageRoot());

		const config = JSON.parse(
			readFileSync(join(codexDir, "hooks.json"), "utf-8"),
		);
		const commands = config.hooks.SessionStart.flatMap(
			(entry: { hooks: Array<{ command?: string }> }) =>
				entry.hooks.map((hook) => hook.command),
		);
		expect(commands).toContain("node user-hook.js");
		expect(
			commands.filter((command: string) =>
				command?.includes("session-start.js"),
			),
		).toHaveLength(1);
		expect(commands).not.toContain("node .codex/hooks/session-start.js");
		expect(config.hooks.PreToolUse).toBeUndefined();
		expect(config.hooks.SubagentStart).toBeUndefined();
		expect(config.hooks.SubagentStop).toBeUndefined();
		expect(existsSync(join(codexDir, "hooks", "pre-tool-use.js"))).toBe(false);
	});

	it("installs agents as bare-name TOML files into .codex/agents", () => {
		const projectDir = makeTempDir();
		setupCodex(projectDir, getPackageRoot());
		const agentsDir = join(projectDir, ".codex", "agents");
		for (const name of [
			"check",
			"debug",
			"implement",
			"learn-summarizer",
			"research",
		]) {
			expect(existsSync(join(agentsDir, `${name}.toml`))).toBe(true);
		}
		expect(existsSync(join(agentsDir, "task-reviewer.toml"))).toBe(false);
		const toml = readFileSync(join(agentsDir, "check.toml"), "utf-8");
		expect(toml).toContain('name = "check"');
		expect(toml).toMatch(/^description = ".+"$/m);
		expect(toml).toContain('developer_instructions = """');
		expect(toml).toContain('model = "gpt-5.6-sol"');
		expect(toml).toContain('model_reasoning_effort = "high"');
		expect(toml).not.toMatch(/^sandbox_mode/m);
		const summarizer = readFileSync(
			join(agentsDir, "learn-summarizer.toml"),
			"utf-8",
		);
		const implement = readFileSync(join(agentsDir, "implement.toml"), "utf-8");
		expect(implement).toContain('model = "gpt-5.6-terra"');
		expect(implement).toContain('model_reasoning_effort = "medium"');
		expect(summarizer).toContain('model = "gpt-5.6-terra"');
		expect(summarizer).toContain('model_reasoning_effort = "low"');
		// platforms: qoder 声明的 agent 不进入 Codex 产物
		expect(existsSync(join(agentsDir, "adversarial-reviewer.toml"))).toBe(
			false,
		);
	});

	it("removes legacy managed agent TOML files", () => {
		const projectDir = makeTempDir();
		const agentsDir = join(projectDir, ".codex", "agents");
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(join(agentsDir, "spec-reviewer.toml"), 'name = "x"\n');
		writeFileSync(join(agentsDir, "task-review-shard.toml"), 'name = "s"\n');
		writeFileSync(join(agentsDir, "task-reviewer.toml"), 'name = "r"\n');
		writeFileSync(join(agentsDir, "user-own.toml"), 'name = "y"\n');

		setupCodex(projectDir, makePackageRoot(true));

		expect(existsSync(join(agentsDir, "spec-reviewer.toml"))).toBe(false);
		expect(existsSync(join(agentsDir, "task-review-shard.toml"))).toBe(false);
		expect(existsSync(join(agentsDir, "task-reviewer.toml"))).toBe(false);
		// 用户自建 agent 不动
		expect(existsSync(join(agentsDir, "user-own.toml"))).toBe(true);
	});

	it("removes superharness-prefixed dirs from legacy .codex/skills and drops empty dir", () => {
		const projectDir = makeTempDir();
		const legacyDir = join(projectDir, ".codex", "skills");
		mkdirSync(join(legacyDir, "superharness-brainstorm"), { recursive: true });
		writeFileSync(
			join(legacyDir, "superharness-brainstorm", "SKILL.md"),
			"old",
		);

		setupCodex(projectDir, makePackageRoot());

		// 旧托管目录被清理，且目录空了整个删除
		expect(existsSync(legacyDir)).toBe(false);
	});

	it("keeps non-prefixed content in legacy .codex/skills", () => {
		const projectDir = makeTempDir();
		const legacyDir = join(projectDir, ".codex", "skills");
		mkdirSync(join(legacyDir, "superharness-brainstorm"), { recursive: true });
		mkdirSync(join(legacyDir, "user-skill"), { recursive: true });
		writeFileSync(join(legacyDir, "user-skill", "SKILL.md"), "mine");

		setupCodex(projectDir, makePackageRoot());

		expect(existsSync(join(legacyDir, "superharness-brainstorm"))).toBe(false);
		expect(
			readFileSync(join(legacyDir, "user-skill", "SKILL.md"), "utf-8"),
		).toBe("mine");
	});

	it("does not log cleanup when legacy .codex/skills has only user content", () => {
		const projectDir = makeTempDir();
		const legacyDir = join(projectDir, ".codex", "skills");
		mkdirSync(join(legacyDir, "user-skill"), { recursive: true });
		writeFileSync(join(legacyDir, "user-skill", "SKILL.md"), "mine");
		const logSpy = vi.spyOn(console, "log");

		try {
			setupCodex(projectDir, makePackageRoot());

			// 用户内容原样保留，目录仍存在
			expect(existsSync(legacyDir)).toBe(true);
			expect(
				readFileSync(join(legacyDir, "user-skill", "SKILL.md"), "utf-8"),
			).toBe("mine");
			// 没删任何东西就不该宣称清理过
			const logged = logSpy.mock.calls.map((args) => args.join(" ")).join("\n");
			expect(logged).not.toContain("已清理旧安装路径");
		} finally {
			logSpy.mockRestore();
		}
	});
});
