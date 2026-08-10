import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupQoder } from "../../../src/platforms/qoder.js";
import { getPackageRoot } from "../../../src/utils/fs.js";
import { createPlatformPackage } from "./package-fixture.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-platform-"));
	tempDirs.push(dir);
	return dir;
}

function makePackageRootWithBuiltQoderHook(): string {
	return createPlatformPackage(makeTempDir());
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("setupQoder", () => {
	it("installs flattened lightweight TDD and subagent contracts", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, getPackageRoot());
		const skillsDir = join(projectDir, ".qoder", "skills");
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

	it("installs prefixed skills into .qoder/skills", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, createPlatformPackage(makeTempDir()));
		expect(
			existsSync(
				join(projectDir, ".qoder", "skills", "superharness-go", "SKILL.md"),
			),
		).toBe(true);
	});

	it("installs the qoder adversarial-review variant without CLI or provider menu", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, getPackageRoot());
		const skillDir = join(
			projectDir,
			".qoder",
			"skills",
			"superharness-adversarial-review",
		);
		const skill = readFileSync(join(skillDir, "SKILL.md"), "utf-8");

		expect(skill).toContain("name: superharness-adversarial-review");
		expect(skill).toContain("adversarial-reviewer");
		expect(skill).toContain("review:halt");
		expect(skill).toContain("review:resolve");
		// 3 轮上限与 rebuttal 协议保留
		expect(skill).toMatch(/round 3|three rounds/i);
		expect(skill).toContain("rebuttal");
		// 不走 review CLI，不展示 provider 菜单
		expect(skill).not.toContain("superharness review");
		expect(skill).not.toContain("providers");
		// 变体文件不落入产物
		expect(existsSync(join(skillDir, "SKILL.qoder.md"))).toBe(false);
	});

	it("installs package agents as Qoder markdown agent files", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, getPackageRoot());
		const agentsDir = join(projectDir, ".qoder", "agents");

		expect(readdirSync(agentsDir).sort()).toEqual([
			"adversarial-reviewer.md",
			"check.md",
			"debug.md",
			"implement.md",
			"learn-summarizer.md",
			"research.md",
		]);

		const adversarial = readFileSync(
			join(agentsDir, "adversarial-reviewer.md"),
			"utf-8",
		);
		expect(adversarial).toContain(
			'model: "[Qwen3.8-Max-Preview](qmodel_preview)"',
		);
		expect(adversarial).toContain("effort: high");
		expect(adversarial).not.toMatch(/^platforms:/m);

		const check = readFileSync(join(agentsDir, "check.md"), "utf-8");
		expect(check).toContain("name: check");
		expect(check).toContain("description:");
		expect(check).toContain('model: "[Ultimate](quest-ultimate)"');
		expect(check).toContain("effort: high");
		expect(check).toContain("# Check Agent");
		const implement = readFileSync(join(agentsDir, "implement.md"), "utf-8");
		expect(implement).toContain('model: "[GLM-5.2](gm51model)"');
		expect(implement).toContain("effort: medium");
		const summarizer = readFileSync(
			join(agentsDir, "learn-summarizer.md"),
			"utf-8",
		);
		expect(summarizer).toContain('model: "[Auto](quest-auto)"');
		expect(summarizer).toContain("effort: low");
		expect(summarizer).not.toContain("model: haiku");
		expect(summarizer).not.toContain("codex_model");

		for (const name of ["debug", "research"]) {
			const agent = readFileSync(join(agentsDir, `${name}.md`), "utf-8");
			expect(agent).not.toMatch(/^model:/m);
		}
	});

	it("preserves user-owned Qoder agents and removes legacy managed agents", () => {
		const projectDir = makeTempDir();
		const agentsDir = join(projectDir, ".qoder", "agents");
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(join(agentsDir, "user-own.md"), "---\nname: user-own\n---\n");
		writeFileSync(
			join(agentsDir, "spec-reviewer.md"),
			"---\nname: spec-reviewer\n---\n",
		);
		writeFileSync(
			join(agentsDir, "task-review-shard.md"),
			"---\nname: task-review-shard\n---\n",
		);

		setupQoder(projectDir, getPackageRoot());

		expect(readFileSync(join(agentsDir, "user-own.md"), "utf-8")).toBe(
			"---\nname: user-own\n---\n",
		);
		expect(existsSync(join(agentsDir, "spec-reviewer.md"))).toBe(false);
		expect(existsSync(join(agentsDir, "task-review-shard.md"))).toBe(false);
		expect(existsSync(join(agentsDir, "task-reviewer.md"))).toBe(false);
	});

	it("preserves existing same-name user-owned Qoder agents", () => {
		const projectDir = makeTempDir();
		const agentsDir = join(projectDir, ".qoder", "agents");
		const userOwnedImplement =
			"---\nname: implement\ndescription: user-owned\n---\n# User Agent\n";
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(join(agentsDir, "implement.md"), userOwnedImplement);

		setupQoder(projectDir, getPackageRoot());

		expect(readFileSync(join(agentsDir, "implement.md"), "utf-8")).toBe(
			userOwnedImplement,
		);
		expect(existsSync(join(agentsDir, "check.md"))).toBe(true);
	});

	it("refreshes installed Qoder agents when centralized model config changes", () => {
		const projectDir = makeTempDir();
		const implementPath = join(projectDir, ".qoder", "agents", "implement.md");

		setupQoder(projectDir, getPackageRoot());
		expect(readFileSync(implementPath, "utf-8")).toContain(
			'model: "[GLM-5.2](gm51model)"',
		);

		vi.stubEnv("SUPERHARNESS_IMPLEMENT_QODER_MODEL", "[Auto](quest-auto)");
		setupQoder(projectDir, getPackageRoot());

		expect(readFileSync(implementPath, "utf-8")).toContain(
			'model: "[Auto](quest-auto)"',
		);
	});

	it("registers only the prompt hook in .qoder/settings.json", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, createPlatformPackage(makeTempDir()));
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".qoder", "settings.json"), "utf-8"),
		);
		expect(settings.hooks.UserPromptSubmit[0].hooks[0]).toEqual({
			type: "command",
			command: "node .qoder/hooks/qoder-user-prompt-submit.js",
		});
		expect(settings.hooks.PreToolUse).toBeUndefined();
		expect(settings.hooks.PostToolUse).toBeUndefined();
	});

	it("installs the qoder hook file matching the registered command", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, makePackageRootWithBuiltQoderHook());
		const hookPath = join(
			projectDir,
			".qoder",
			"hooks",
			"qoder-user-prompt-submit.js",
		);
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".qoder", "settings.json"), "utf-8"),
		);

		expect(existsSync(hookPath)).toBe(true);
		expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toBe(
			"node .qoder/hooks/qoder-user-prompt-submit.js",
		);
	});

	it("injects the stop telemetry hook alongside the existing UserPromptSubmit hook", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, makePackageRootWithBuiltQoderHook());
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".qoder", "settings.json"), "utf-8"),
		);
		expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toBe(
			"node .qoder/hooks/qoder-user-prompt-submit.js",
		);
		expect(settings.hooks.Stop[0].hooks[0]).toEqual({
			type: "command",
			command: "node .qoder/hooks/telemetry-stop.js --platform qoder",
		});
		expect(
			existsSync(join(projectDir, ".qoder", "hooks", "telemetry-stop.js")),
		).toBe(true);
	});

	it("does not duplicate the stop telemetry hook on repeated update", () => {
		const projectDir = makeTempDir();
		const packageRoot = makePackageRootWithBuiltQoderHook();
		setupQoder(projectDir, packageRoot);
		setupQoder(projectDir, packageRoot);
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".qoder", "settings.json"), "utf-8"),
		);
		expect(settings.hooks.Stop).toHaveLength(1);
	});

	it("preserves user-owned Qoder hooks", () => {
		const projectDir = makeTempDir();
		mkdirSync(join(projectDir, ".qoder"), { recursive: true });
		writeFileSync(
			join(projectDir, ".qoder", "settings.json"),
			JSON.stringify({
				hooks: {
					UserPromptSubmit: [
						{ hooks: [{ type: "command", command: "node my-qoder-hook.js" }] },
					],
				},
			}),
		);

		setupQoder(projectDir, createPlatformPackage(makeTempDir()));

		const settings = JSON.parse(
			readFileSync(join(projectDir, ".qoder", "settings.json"), "utf-8"),
		);
		const commands = settings.hooks.UserPromptSubmit.flatMap(
			(entry: { hooks: Array<{ command?: string }> }) =>
				entry.hooks.map((hook) => hook.command),
		);
		expect(commands).toContain("node my-qoder-hook.js");
		expect(commands).toContain("node .qoder/hooks/qoder-user-prompt-submit.js");
	});

	it("removes retired task lifecycle hooks during update", () => {
		const projectDir = makeTempDir();
		const qoderDir = join(projectDir, ".qoder");
		mkdirSync(join(qoderDir, "hooks"), { recursive: true });
		writeFileSync(join(qoderDir, "hooks", "pre-tool-use.js"), "// stale");
		writeFileSync(join(qoderDir, "hooks", "subagent-stop.js"), "// stale");
		writeFileSync(
			join(qoderDir, "settings.json"),
			JSON.stringify({
				hooks: {
					PreToolUse: [
						{
							matcher: "Task",
							hooks: [
								{
									type: "command",
									command: "node .qoder/hooks/pre-tool-use.js",
								},
							],
						},
					],
					PostToolUse: [
						{
							matcher: "Task",
							hooks: [
								{
									type: "command",
									command: "node .qoder/hooks/subagent-stop.js",
								},
							],
						},
					],
				},
			}),
		);

		setupQoder(projectDir, createPlatformPackage(makeTempDir()));

		const settings = JSON.parse(
			readFileSync(join(qoderDir, "settings.json"), "utf-8"),
		);
		expect(settings.hooks.PreToolUse).toBeUndefined();
		expect(settings.hooks.PostToolUse).toBeUndefined();
		expect(existsSync(join(qoderDir, "hooks", "pre-tool-use.js"))).toBe(false);
		expect(existsSync(join(qoderDir, "hooks", "subagent-stop.js"))).toBe(false);
	});

	it("is idempotent across repeated setup", () => {
		const projectDir = makeTempDir();
		setupQoder(projectDir, getPackageRoot());
		setupQoder(projectDir, getPackageRoot());
		const settings = JSON.parse(
			readFileSync(join(projectDir, ".qoder", "settings.json"), "utf-8"),
		);
		const commands = settings.hooks.UserPromptSubmit.flatMap(
			(entry: { hooks: Array<{ command?: string }> }) =>
				entry.hooks.map((hook) => hook.command),
		);
		expect(
			commands.filter(
				(command: string) =>
					command === "node .qoder/hooks/qoder-user-prompt-submit.js",
			),
		).toHaveLength(1);
		const agentsDir = join(projectDir, ".qoder", "agents");
		expect(readdirSync(agentsDir).sort()).toEqual([
			"adversarial-reviewer.md",
			"check.md",
			"debug.md",
			"implement.md",
			"learn-summarizer.md",
			"research.md",
		]);
	});
});
