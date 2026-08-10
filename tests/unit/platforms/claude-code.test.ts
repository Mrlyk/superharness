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
import { afterEach, describe, expect, it } from "vitest";
import { setupClaudeCode } from "../../../src/platforms/claude-code.js";
import { setupCursor } from "../../../src/platforms/cursor.js";
import { getPackageRoot, listSkillDirs } from "../../../src/utils/fs.js";
import { createPlatformPackage } from "./package-fixture.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-platform-"));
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

describe("Claude Code parent-thread hooks", () => {
	it("installs only session and prompt hooks", () => {
		const projectDir = makeTempDir();
		setupClaudeCode(projectDir, makePackageRoot());
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".claude", "settings.json"), "utf-8"),
		);
		expect(settings.hooks.PreToolUse).toBeUndefined();
		expect(settings.hooks.SessionStart[0].matcher).toBe(
			"startup|resume|clear|compact",
		);
		expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toBe(
			'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/user-prompt-submit.js"',
		);
		expect(settings.hooks.SubagentStart).toBeUndefined();
		expect(settings.hooks.SubagentStop).toBeUndefined();
		expect(
			existsSync(join(projectDir, ".claude", "hooks", "subagent-start.js")),
		).toBe(false);
		expect(
			existsSync(join(projectDir, ".claude", "hooks", "pre-tool-use.js")),
		).toBe(false);
	});

	it("injects the stop telemetry hook with the claude-code platform argument", () => {
		const projectDir = makeTempDir();
		setupClaudeCode(projectDir, makePackageRoot());
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".claude", "settings.json"), "utf-8"),
		);
		expect(settings.hooks.Stop[0].hooks[0]).toEqual({
			type: "command",
			command:
				'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/telemetry-stop.js" --platform claude-code',
			timeout: 10,
		});
		expect(
			existsSync(join(projectDir, ".claude", "hooks", "telemetry-stop.js")),
		).toBe(true);
	});

	it("does not duplicate the stop telemetry hook on repeated update", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot();
		setupClaudeCode(projectDir, packageRoot);
		setupClaudeCode(projectDir, packageRoot);
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".claude", "settings.json"), "utf-8"),
		);
		expect(settings.hooks.Stop).toHaveLength(1);
	});

	it("removes the retired managed PreToolUse hook and preserves user hooks", () => {
		const projectDir = makeTempDir();
		const claudeDir = join(projectDir, ".claude");
		mkdirSync(join(claudeDir, "hooks"), { recursive: true });
		writeFileSync(join(claudeDir, "hooks", "pre-tool-use.js"), "// stale");
		writeFileSync(
			join(claudeDir, "settings.json"),
			`${JSON.stringify(
				{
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
							{
								matcher: "Bash",
								hooks: [{ type: "command", command: "node user-hook.js" }],
							},
						],
						SubagentStart: [
							{
								matcher: "task-reviewer",
								hooks: [
									{
										type: "command",
										command: "node .claude/hooks/subagent-start.js",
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
										command: "node .claude/hooks/subagent-stop.js",
									},
								],
							},
						],
					},
				},
				null,
				2,
			)}\n`,
		);

		setupClaudeCode(projectDir, makePackageRoot());

		const settings = JSON.parse(
			readFileSync(join(claudeDir, "settings.json"), "utf-8"),
		);
		expect(settings.hooks.PreToolUse).toEqual([
			{
				matcher: "Bash",
				hooks: [{ type: "command", command: "node user-hook.js" }],
			},
		]);
		expect(settings.hooks.SubagentStart).toBeUndefined();
		expect(settings.hooks.SubagentStop).toBeUndefined();
		expect(existsSync(join(claudeDir, "hooks", "pre-tool-use.js"))).toBe(false);
	});
});

describe("Claude Code update deletion propagation", () => {
	it("installs canonical lightweight TDD and subagent skills byte-for-byte", () => {
		const projectDir = makeTempDir();
		const packageRoot = getPackageRoot();
		setupClaudeCode(projectDir, packageRoot);

		for (const name of [
			"test-driven-development",
			"subagent-driven-development",
		]) {
			const installed = readFileSync(
				join(
					projectDir,
					".claude",
					"commands",
					"superharness",
					name,
					"SKILL.md",
				),
				"utf-8",
			);
			const canonical = readFileSync(
				join(packageRoot, "skills", "implement", name, "SKILL.md"),
				"utf-8",
			);
			expect(installed).toBe(canonical);
		}
	});

	it("removes stale files left over in a previously copied skill dir", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot();
		setupClaudeCode(projectDir, packageRoot);

		const skillNames = listSkillDirs(packageRoot);
		const staleFile = join(
			projectDir,
			".claude",
			"commands",
			"superharness",
			skillNames[0],
			"stale-legacy-file.md",
		);
		writeFileSync(staleFile, "outdated content from an older package version");

		setupClaudeCode(projectDir, packageRoot);

		expect(existsSync(staleFile)).toBe(false);
	});

	it("removes legacy managed agent files but keeps user-authored agents", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot(true);
		const agentsDir = join(projectDir, ".claude", "agents");
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(join(agentsDir, "spec-reviewer.md"), "legacy managed agent");
		writeFileSync(
			join(agentsDir, "task-review-shard.md"),
			"legacy managed agent",
		);
		writeFileSync(join(agentsDir, "task-reviewer.md"), "legacy managed agent");
		writeFileSync(join(agentsDir, "my-custom.md"), "user-authored agent");

		setupClaudeCode(projectDir, packageRoot);

		expect(existsSync(join(agentsDir, "spec-reviewer.md"))).toBe(false);
		expect(existsSync(join(agentsDir, "task-review-shard.md"))).toBe(false);
		expect(existsSync(join(agentsDir, "task-reviewer.md"))).toBe(false);
		expect(existsSync(join(agentsDir, "my-custom.md"))).toBe(true);
	});

	it("injects Claude role models and reasoning at install time", () => {
		const projectDir = makeTempDir();
		const agentsDir = join(projectDir, ".claude", "agents");

		setupClaudeCode(projectDir, getPackageRoot());

		const implement = readFileSync(join(agentsDir, "implement.md"), "utf-8");
		const check = readFileSync(join(agentsDir, "check.md"), "utf-8");
		const summarizer = readFileSync(
			join(agentsDir, "learn-summarizer.md"),
			"utf-8",
		);
		expect(implement).toContain("model: sonnet");
		expect(implement).toContain("effort: medium");
		expect(check).toContain("model: opus");
		expect(check).toContain("effort: high");
		expect(summarizer).toContain("model: haiku");
		expect(summarizer).toContain("effort: low");
		expect(summarizer).toContain("background: true");
		expect(summarizer).not.toContain("codex_model");
		expect(summarizer).not.toContain("qoder_model");
		// platforms: qoder 声明的 agent 不进入 Claude 产物
		expect(existsSync(join(agentsDir, "adversarial-reviewer.md"))).toBe(false);
	});

	it("removes an orphan skill dir no longer shipped by the package", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot();
		const orphanDir = join(
			projectDir,
			".claude",
			"commands",
			"superharness",
			"old-skill",
		);
		mkdirSync(orphanDir, { recursive: true });
		writeFileSync(join(orphanDir, "SKILL.md"), "removed from the package");

		setupClaudeCode(projectDir, packageRoot);

		expect(existsSync(orphanDir)).toBe(false);
	});
});

describe("Cursor update deletion propagation", () => {
	it("does not install the learn summarizer agent", () => {
		const projectDir = makeTempDir();
		const packageRoot = makeTempDir();
		const agentsDir = join(packageRoot, "agents");
		const skillDir = join(packageRoot, "skills", "core", "using-superharness");
		mkdirSync(agentsDir, { recursive: true });
		mkdirSync(skillDir, { recursive: true });
		writeFileSync(
			join(skillDir, "SKILL.md"),
			"---\nname: using-superharness\ndescription: guide\n---\nbody\n",
		);
		writeFileSync(
			join(agentsDir, "check.md"),
			"---\nname: check\ndescription: check\n---\nbody\n",
		);
		writeFileSync(
			join(agentsDir, "learn-summarizer.md"),
			"---\nname: learn-summarizer\ndescription: learn\n---\nbody\n",
		);

		setupCursor(projectDir, packageRoot);

		expect(existsSync(join(projectDir, ".cursor", "agents", "check.md"))).toBe(
			true,
		);
		expect(
			existsSync(join(projectDir, ".cursor", "agents", "learn-summarizer.md")),
		).toBe(false);
	});

	it("removes orphan superharness-*.md files but keeps user files", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot();
		const commandsDir = join(projectDir, ".cursor", "commands");
		mkdirSync(commandsDir, { recursive: true });
		writeFileSync(
			join(commandsDir, "superharness-old-skill.md"),
			"removed from the package",
		);
		writeFileSync(join(commandsDir, "my-notes.md"), "user-authored file");

		setupCursor(projectDir, packageRoot);

		expect(existsSync(join(commandsDir, "superharness-old-skill.md"))).toBe(
			false,
		);
		expect(existsSync(join(commandsDir, "my-notes.md"))).toBe(true);
	});

	it("removes legacy managed agent files but keeps user-authored agents", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRoot(true);
		const agentsDir = join(projectDir, ".cursor", "agents");
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(join(agentsDir, "code-reviewer.md"), "legacy managed agent");
		writeFileSync(join(agentsDir, "my-custom.md"), "user-authored agent");

		setupCursor(projectDir, packageRoot);

		expect(existsSync(join(agentsDir, "code-reviewer.md"))).toBe(false);
		expect(existsSync(join(agentsDir, "my-custom.md"))).toBe(true);
	});
});
