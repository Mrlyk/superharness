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
import { resolveAgentModel } from "../../../src/platforms/agent-models.js";
import { setupCursor } from "../../../src/platforms/cursor.js";
import { getPackageRoot } from "../../../src/utils/fs.js";
import { createPlatformPackage } from "./package-fixture.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-platform-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
	vi.unstubAllEnvs();
});

describe("setupCursor userPromptSubmit registration", () => {
	it("installs directory-style lightweight TDD and subagent contracts", () => {
		const projectDir = makeTempDir();
		setupCursor(projectDir, getPackageRoot());
		const skillsDir = join(projectDir, ".cursor", "skills");
		const tdd = readFileSync(
			join(skillsDir, "superharness-test-driven-development", "SKILL.md"),
			"utf-8",
		);
		const sdd = readFileSync(
			join(skillsDir, "superharness-subagent-driven-development", "SKILL.md"),
			"utf-8",
		);
		expect(tdd).toContain("One seam, one test, one minimal implementation");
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

	it("installs skills as prefixed directories with subdirectories and rewritten refs, and does not create .cursor/commands", () => {
		const projectDir = makeTempDir();
		setupCursor(projectDir, getPackageRoot());
		const skillsDir = join(projectDir, ".cursor", "skills");

		const goSkillMd = readFileSync(
			join(skillsDir, "superharness-go", "SKILL.md"),
			"utf-8",
		);
		expect(goSkillMd).toMatch(/^name:\s*superharness-go$/m);
		expect(goSkillMd).not.toContain("superharness:");

		expect(
			existsSync(join(skillsDir, "superharness-e2e-verify", "references")),
		).toBe(true);

		expect(existsSync(join(projectDir, ".cursor", "commands"))).toBe(false);
	});

	it("removes legacy managed flat skill files while preserving user files", () => {
		const projectDir = makeTempDir();
		const commandsDir = join(projectDir, ".cursor", "commands");
		mkdirSync(commandsDir, { recursive: true });
		writeFileSync(
			join(commandsDir, "superharness-go.md"),
			"legacy managed content",
		);
		writeFileSync(join(commandsDir, "my-note.md"), "user content");

		setupCursor(projectDir, getPackageRoot());

		expect(existsSync(join(commandsDir, "superharness-go.md"))).toBe(false);
		expect(existsSync(join(commandsDir, "my-note.md"))).toBe(true);
	});

	it("injects Cursor role models at install time", () => {
		const projectDir = makeTempDir();
		setupCursor(projectDir, getPackageRoot());
		const implement = readFileSync(
			join(projectDir, ".cursor", "agents", "implement.md"),
			"utf-8",
		);
		const check = readFileSync(
			join(projectDir, ".cursor", "agents", "check.md"),
			"utf-8",
		);
		for (const agent of [implement, check]) {
			expect(agent).not.toContain("claude_model_env");
			expect(agent).not.toContain("codex_model");
			expect(agent).not.toContain("qoder_model");
		}
		expect(implement).toContain("model: gpt-5.6-terra");
		expect(check).toContain("model: claude-opus-5[effort=high]");
		expect(implement).not.toMatch(/^effort:/m);
		expect(check).not.toMatch(/^effort:/m);
		expect(
			existsSync(join(projectDir, ".cursor", "agents", "task-reviewer.md")),
		).toBe(false);
	});

	it("does not install qoder-only agents", () => {
		const projectDir = makeTempDir();
		setupCursor(projectDir, getPackageRoot());
		expect(
			existsSync(
				join(projectDir, ".cursor", "agents", "adversarial-reviewer.md"),
			),
		).toBe(false);
	});

	it("resolves cursor implement model to gpt-5.6-terra", () => {
		const config = resolveAgentModel("cursor", "implement");
		expect(config).toEqual({ model: "gpt-5.6-terra" });
	});

	it("resolves cursor check model to claude-opus-5[effort=high]", () => {
		const config = resolveAgentModel("cursor", "check");
		expect(config).toEqual({ model: "claude-opus-5[effort=high]" });
	});

	it("supports cursor model environment variable override", () => {
		vi.stubEnv("SUPERHARNESS_REVIEWER_CURSOR_MODEL", "composer-2");
		const config = resolveAgentModel("cursor", "check");
		expect(config?.model).toBe("composer-2");
	});

	it("writes hooks.json in Cursor's native flat schema on a fresh install", () => {
		const projectDir = makeTempDir();
		setupCursor(projectDir, createPlatformPackage(makeTempDir()));
		const config = JSON.parse(
			readFileSync(join(projectDir, ".cursor", "hooks.json"), "utf-8"),
		);
		expect(config).toEqual({
			version: 1,
			hooks: {
				sessionStart: [
					{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
				],
				beforeSubmitPrompt: [
					{ command: "node .cursor/hooks/user-prompt-submit.js", timeout: 10 },
				],
			},
		});
		expect(config.hooks.userPromptSubmit).toBeUndefined();
	});

	it("upgrades a legacy nested install by removing old entries and the userPromptSubmit key", () => {
		const projectDir = makeTempDir();
		const hooksPath = join(projectDir, ".cursor", "hooks.json");
		mkdirSync(join(projectDir, ".cursor"), { recursive: true });
		writeFileSync(
			hooksPath,
			JSON.stringify({
				version: 1,
				hooks: {
					sessionStart: [
						{
							hooks: [
								{
									type: "command",
									command: "node .cursor/hooks/session-start.js",
									timeout: 10,
								},
							],
						},
					],
					userPromptSubmit: [
						{
							hooks: [
								{
									type: "command",
									command: "node .cursor/hooks/user-prompt-submit.js",
									timeout: 10,
								},
							],
						},
					],
				},
			}),
		);

		setupCursor(projectDir, createPlatformPackage(makeTempDir()));

		const config = JSON.parse(readFileSync(hooksPath, "utf-8"));
		expect(config.hooks.userPromptSubmit).toBeUndefined();
		expect(config.hooks.sessionStart).toEqual([
			{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
		]);
		expect(config.hooks.beforeSubmitPrompt).toEqual([
			{ command: "node .cursor/hooks/user-prompt-submit.js", timeout: 10 },
		]);
	});

	it("preserves user-owned hook entries across events", () => {
		const projectDir = makeTempDir();
		const hooksPath = join(projectDir, ".cursor", "hooks.json");
		mkdirSync(join(projectDir, ".cursor"), { recursive: true });
		writeFileSync(
			hooksPath,
			JSON.stringify({
				version: 1,
				hooks: {
					sessionStart: [{ command: "./my-hook.sh" }],
					beforeShellExecution: [{ command: "./guard.sh" }],
				},
			}),
		);

		setupCursor(projectDir, createPlatformPackage(makeTempDir()));

		const config = JSON.parse(readFileSync(hooksPath, "utf-8"));
		expect(config.hooks.sessionStart).toContainEqual({
			command: "./my-hook.sh",
		});
		expect(config.hooks.beforeShellExecution).toEqual([
			{ command: "./guard.sh" },
		]);
	});
});
