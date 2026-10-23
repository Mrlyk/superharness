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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initCommand } from "../../../src/commands/init.js";

interface ExitError extends Error {
	code: number;
}

function makeExitMock() {
	return vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
		const err = new Error(`__exit__:${code ?? 0}`) as ExitError;
		err.code = code ?? 0;
		throw err;
	}) as never);
}

async function runInit(args: string[]): Promise<number> {
	const exitMock = makeExitMock();
	try {
		await initCommand.parseAsync([
			"node",
			"init",
			"--skill",
			"batch-grill-me",
			...args,
		]);
		return 0;
	} catch (err) {
		const e = err as ExitError;
		if (e.message?.startsWith("__exit__:")) return e.code;
		throw err;
	} finally {
		exitMock.mockRestore();
	}
}

describe("init command", () => {
	let projectDir: string;
	let originalCwd: string;
	let logSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		originalCwd = process.cwd();
		projectDir = mkdtempSync(join(tmpdir(), "sh-init-"));
		process.chdir(projectDir);
		vi.stubEnv("SUPERHARNESS_HOME", join(projectDir, "state"));
		vi.stubEnv("SUPERHARNESS_USER_HOME", join(projectDir, "user"));
		logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		process.chdir(originalCwd);
		rmSync(projectDir, { recursive: true, force: true });
		logSpy.mockRestore();
	});

	it("installs only explicitly selected capabilities and allows skills add to extend the Runtime", async () => {
		expect(await runInit([])).toBe(0);
		expect(readdirSync(join(projectDir, ".agents/skills"))).toEqual([
			"superharness-batch-grill-me",
		]);
		const { createSkillsCommand } = await import(
			"../../../src/commands/skills.js"
		);
		await createSkillsCommand().parseAsync([
			"node",
			"skills",
			"add",
			"test-driven-development",
			"--agent",
			"codex",
			"--project",
			"--yes",
		]);
		expect(readdirSync(join(projectDir, ".agents/skills"))).toEqual([
			"superharness-batch-grill-me",
			"superharness-test-driven-development",
		]);
		expect(
			readFileSync(
				join(
					projectDir,
					".agents/skills/superharness-test-driven-development/SKILL.md",
				),
				"utf8",
			),
		).toContain("policy: agent-auto");
	});

	it("resolves Qoder Runtime dependencies through the shared installer", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"qoder",
			"--skill",
			"implement",
		]);
		expect(readdirSync(join(projectDir, ".agents/skills"))).toEqual([
			"superharness-implement",
			"superharness-implementation-review",
			"superharness-test-driven-development",
		]);
	});
	it("keeps failed first-time tool preparation retryable without force", async () => {
		const blocked = join(projectDir, "blocked-tools");
		writeFileSync(blocked, "Not a directory");
		vi.stubEnv("SUPERHARNESS_E2E_HOME", blocked);
		await expect(
			initCommand.parseAsync(["node", "init", "--skill", "e2e-execute"]),
		).rejects.toThrow();
		expect(existsSync(join(projectDir, ".superharness/config.yaml"))).toBe(
			false,
		);
		expect(await runInit([])).toBe(0);
	});
	it("makes a force reset match the newly selected capability set", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--skill",
			"test-driven-development",
		]);
		expect(await runInit(["--force", "--yes"])).toBe(0);
		expect(readdirSync(join(projectDir, ".agents/skills"))).toEqual([
			"superharness-batch-grill-me",
		]);
	});

	it("protects existing project specifications even when config.yaml is missing", async () => {
		const spec = join(projectDir, ".superharness/spec/guides");
		mkdirSync(spec, { recursive: true });
		writeFileSync(join(spec, "index.md"), "User-owned specification");
		expect(await runInit([])).toBe(1);
		expect(readFileSync(join(spec, "index.md"), "utf8")).toBe(
			"User-owned specification",
		);
		expect(existsSync(join(projectDir, ".superharness/config.yaml"))).toBe(
			false,
		);
	});

	it("creates .superharness/ with rendered platforms and _meta", async () => {
		const code = await runInit(["--platforms", "claude-code,cursor"]);
		expect(code).toBe(0);

		const configPath = join(projectDir, ".superharness", "config.yaml");
		expect(existsSync(configPath)).toBe(true);

		const config = readFileSync(configPath, "utf-8");
		expect(config).toContain("- claude-code");
		expect(config).toContain("- cursor");
		expect(config).toContain("_meta:");
		expect(config).toMatch(/superharnessVersion: ".+"/);
		expect(config).toContain("review:\n  mode: on-demand");
		expect(config).toContain("off | on-demand");
		expect(config).not.toContain("max_parallel_agents");

		const usageGuidePath = join(
			projectDir,
			".superharness",
			"using-superharness.md",
		);
		expect(existsSync(usageGuidePath)).toBe(true);
		expect(readFileSync(usageGuidePath, "utf-8")).toContain(
			"name: using-superharness",
		);
		expect(existsSync(join(projectDir, ".superharness", "workflow.md"))).toBe(
			false,
		);

		const gitignore = readFileSync(
			join(projectDir, ".superharness", ".gitignore"),
			"utf-8",
		);
		expect(gitignore).toContain("workspace/repo/");
		expect(gitignore).toContain("tasks/*/e2e/");
		expect(gitignore).toContain("trace.jsonl");
		expect(gitignore).toContain("trace.archive/");
		expect(gitignore).toContain("learn-state.json");
		expect(gitignore).toContain("learn-summarizer.lock/");
		expect(gitignore).toContain("/state/");
		expect(config).toContain("runtime:\n  schema_version: 3");
		expect(config).not.toMatch(/^qa:/m);
		expect(config).not.toContain("telemetry:");
	});

	it("installs an actionable project frontend specification", async () => {
		const code = await runInit(["--template", "frontend"]);
		expect(code).toBe(0);

		const specDir = join(projectDir, ".superharness", "spec");
		const architecture = readFileSync(
			join(specDir, "architecture", "index.md"),
			"utf-8",
		);
		const libraryReuse = readFileSync(
			join(specDir, "components", "library-reuse.md"),
			"utf-8",
		);
		const stateManagement = readFileSync(
			join(specDir, "components", "state-management.md"),
			"utf-8",
		);
		const guides = readFileSync(join(specDir, "guides", "index.md"), "utf-8");

		expect(architecture).toContain("app-mobile");
		expect(architecture).toContain("app-pc");
		expect(architecture).toContain("models/");
		expect(architecture).toContain("project request adapter");
		expect(libraryReuse).toContain("Mobile design system");
		expect(libraryReuse).toContain("Desktop design system");
		expect(libraryReuse).toContain("package.json");
		expect(stateManagement).toContain("project's installed state library");
		expect(stateManagement).toContain("createStore");
		expect(stateManagement).toContain("createModel");
		expect(stateManagement).toContain("useModel");
		expect(guides).toContain("../architecture/index.md");

		const installedFiles = [
			architecture,
			libraryReuse,
			stateManagement,
			guides,
			readFileSync(join(specDir, "components", "conventions.md"), "utf-8"),
			readFileSync(join(specDir, "styling", "responsive.md"), "utf-8"),
			readFileSync(join(specDir, "testing", "index.md"), "utf-8"),
		];
		for (const content of installedFiles) {
			expect(content).not.toContain("<!-- TODO:");
		}
	});

	it("refuses to re-init when .superharness/ already exists", async () => {
		await runInit([]);
		const code = await runInit([]);
		expect(code).toBe(1);
	});

	it("--force --yes overrides existing .superharness/", async () => {
		await runInit([]);
		const code = await runInit(["--force", "--yes"]);
		expect(code).toBe(0);
		expect(existsSync(join(projectDir, ".superharness", "config.yaml"))).toBe(
			true,
		);
	});
});
