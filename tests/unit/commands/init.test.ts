import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
		await initCommand.parseAsync(["node", "init", ...args]);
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
		logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		process.chdir(originalCwd);
		rmSync(projectDir, { recursive: true, force: true });
		logSpy.mockRestore();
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
		const workflow = readFileSync(
			join(projectDir, ".superharness", "workflow.md"),
			"utf-8",
		);
		const fullCheck = workflow.slice(
			workflow.indexOf("<!-- [workflow-state:check]"),
			workflow.indexOf("<!-- [workflow-state:complete]"),
		);
		expect(workflow).toContain("N implementers + 1 two-axis review");
		expect(fullCheck).toContain("shell preflight");
		expect(fullCheck).toContain("12000");
		expect(fullCheck).toContain("Spec 轴");
		expect(fullCheck).toContain("Standards 轴");
		expect(fullCheck).toContain("复看");
		expect(fullCheck).toContain("reviewed HEAD");
		expect(fullCheck).not.toContain("task review");
		expect(workflow).not.toContain(
			"N implementers + M local shards + 1 synthesis",
		);
		expect(workflow).not.toContain("task review-coverage");
		expect(workflow).not.toContain("legacy Full");

		const gitignore = readFileSync(
			join(projectDir, ".superharness", ".gitignore"),
			"utf-8",
		);
		expect(gitignore).toContain("workspace/");
		expect(gitignore).toContain("trace.jsonl");
		expect(gitignore).toContain("trace.archive/");
		expect(gitignore).toContain("learn-state.json");
		expect(gitignore).toContain("learn-summarizer.lock/");
		expect(config).toContain("e2e-cases.yaml");
		expect(config).not.toContain("type: builtin");
		expect(config).toContain("telemetry:\n  enabled: false");
	});

	it("appends a cli:init pending telemetry event on success", async () => {
		const code = await runInit([]);
		expect(code).toBe(0);

		const pendingPath = join(
			projectDir,
			".superharness",
			"telemetry",
			"pending-events.jsonl",
		);
		const lines = readFileSync(pendingPath, "utf-8").trim().split("\n");
		const event = JSON.parse(lines[lines.length - 1]);
		expect(event.event).toBe("cli:init");
		expect(event.detail).toContain("outcome=success");
	});

	it("appends a cli:init pending telemetry event when refusing a re-init", async () => {
		await runInit([]);
		const code = await runInit([]);
		expect(code).toBe(1);

		const pendingPath = join(
			projectDir,
			".superharness",
			"telemetry",
			"pending-events.jsonl",
		);
		const lines = readFileSync(pendingPath, "utf-8").trim().split("\n");
		const event = JSON.parse(lines[lines.length - 1]);
		expect(event.event).toBe("cli:init");
		expect(event.detail).toContain("outcome=failure");
	});

	it("installs only Codex when platforms are omitted", async () => {
		const code = await runInit([]);
		expect(code).toBe(0);

		const config = readFileSync(
			join(projectDir, ".superharness", "config.yaml"),
			"utf-8",
		);
		expect(config).toContain("  - codex");
		expect(config).not.toContain("  - claude-code");
		expect(existsSync(join(projectDir, ".agents", "skills"))).toBe(true);
		expect(existsSync(join(projectDir, ".codex", "agents"))).toBe(true);
		expect(existsSync(join(projectDir, ".codex", "hooks.json"))).toBe(true);
		expect(existsSync(join(projectDir, ".claude"))).toBe(false);
		expect(logSpy.mock.calls.flat().join(" ")).toContain(
			"平台: codex (默认，使用 --platforms 可更改)",
		);
	});

	it("installs an actionable frontend specification", async () => {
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
		expect(architecture).toContain("shared platform/request library");
		expect(libraryReuse).toContain("Mobile/H5 UI library");
		expect(libraryReuse).toContain("PC UI library");
		expect(libraryReuse).toContain("package.json");
		expect(stateManagement).toContain("state solution already installed");
		expect(stateManagement).toContain("page store");
		expect(stateManagement).toContain("pure reducers");
		expect(stateManagement).toContain("selector or hook API");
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
