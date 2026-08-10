import { spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 全程 spawn 构建产物 CLI（init/update 各多次）；全量测试并行时 5s 默认超时不够。
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const packageRoot = process.cwd();
const moduleRequire = createRequire(import.meta.url);
const cliPath = join(packageRoot, "dist", "index.js");
const fixtureRoot = join(packageRoot, "tests", "e2e", "fixtures");
const fakeNpm = join(fixtureRoot, "fake-npm.mjs");
const sentinelSource = join(
	fixtureRoot,
	"latest-package",
	"update-project.mjs",
);
const expectedSkillCount = 24;
const implementedPlatforms = [
	"claude-code",
	"codex",
	"cursor",
	"qoder",
] as const;
let tempRoot: string;
let projectDir: string;
let binDir: string;
let globalRoot: string;
let tracePath: string;

function resolveDependencyRoot(dependency: string): string {
	return dirname(moduleRequire.resolve(`${dependency}/package.json`));
}

function readTrace(): Array<Record<string, unknown>> {
	if (!existsSync(tracePath)) return [];
	return readFileSync(tracePath, "utf-8")
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}

function createLatestPackage(useSentinel: boolean): string {
	const source = mkdtempSync(join(tempRoot, "latest-package-"));
	for (const entry of [
		"dist",
		"skills",
		"agents",
		"hooks",
		"spec-templates",
		"templates",
	])
		cpSync(join(packageRoot, entry), join(source, entry), { recursive: true });
	for (const dependency of ["picocolors", "yaml"])
		cpSync(
			resolveDependencyRoot(dependency),
			join(source, "node_modules", dependency),
			{ recursive: true },
		);
	writeFileSync(
		join(source, "package.json"),
		JSON.stringify({
			name: "superharness",
			version: "9.9.9",
			type: "module",
		}),
	);
	if (useSentinel)
		cpSync(
			sentinelSource,
			join(source, "dist", "internal", "update-project.js"),
		);
	return source;
}

function runCli(args: string[], cwd = projectDir, latestPackage?: string) {
	return spawnSync(process.execPath, [cliPath, ...args], {
		cwd,
		encoding: "utf-8",
		env: {
			...process.env,
			PATH: `${binDir}:${process.env.PATH}`,
			FAKE_NPM_GLOBAL_ROOT: globalRoot,
			FAKE_NPM_LATEST_PACKAGE: latestPackage ?? createLatestPackage(false),
			FAKE_NPM_TRACE: tracePath,
		},
	});
}

function managedDirectoryCount(dir: string, prefix = ""): number {
	return readdirSync(dir, { withFileTypes: true }).filter(
		(entry) => entry.isDirectory() && entry.name.startsWith(prefix),
	).length;
}

function expectFlatInstallations(): void {
	const claudeSkills = join(projectDir, ".claude", "commands", "superharness");
	const codexSkills = join(projectDir, ".agents", "skills");
	const cursorSkills = join(projectDir, ".cursor", "skills");
	const qoderSkills = join(projectDir, ".qoder", "skills");
	expect(managedDirectoryCount(claudeSkills)).toBe(expectedSkillCount);
	expect(managedDirectoryCount(codexSkills, "superharness-")).toBe(
		expectedSkillCount,
	);
	expect(managedDirectoryCount(cursorSkills, "superharness-")).toBe(
		expectedSkillCount,
	);
	expect(managedDirectoryCount(qoderSkills, "superharness-")).toBe(
		expectedSkillCount,
	);
	expect(existsSync(join(claudeSkills, "adversarial-review", "SKILL.md"))).toBe(
		true,
	);
	expect(
		existsSync(
			join(codexSkills, "superharness-adversarial-review", "SKILL.md"),
		),
	).toBe(true);
	expect(
		existsSync(
			join(cursorSkills, "superharness-adversarial-review", "SKILL.md"),
		),
	).toBe(true);
	expect(
		existsSync(
			join(qoderSkills, "superharness-adversarial-review", "SKILL.md"),
		),
	).toBe(true);

	for (const dir of [claudeSkills, codexSkills, cursorSkills, qoderSkills]) {
		expect(existsSync(join(dir, "core"))).toBe(false);
		expect(existsSync(join(dir, "in-progress"))).toBe(false);
	}
}

beforeAll(() => {
	const build = spawnSync("npm", ["run", "build"], {
		cwd: packageRoot,
		encoding: "utf-8",
	});
	expect(build.status, build.stderr || build.stdout).toBe(0);
	tempRoot = mkdtempSync(join(tmpdir(), "superharness-cli-e2e-"));
	projectDir = join(tempRoot, "project");
	binDir = join(tempRoot, "bin");
	globalRoot = join(tempRoot, "global");
	tracePath = join(tempRoot, "npm-trace.jsonl");
	mkdirSync(projectDir);
	mkdirSync(binDir);
	cpSync(fakeNpm, join(binDir, "npm"));
	chmodSync(join(binDir, "npm"), 0o755);
});

afterAll(() => rmSync(tempRoot, { recursive: true, force: true }));

describe("built CLI init-to-update lifecycle", () => {
	it("loads the freshly installed updater in the original CLI process", () => {
		const latestPackage = createLatestPackage(true);
		mkdirSync(join(projectDir, ".superharness"));
		const result = runCli(
			["update", "--force", "--yes", "--platforms", "codex"],
			projectDir,
			latestPackage,
		);
		expect(result.status, result.stderr || result.stdout).toBe(0);
		expect(result.stdout).not.toContain("fake npm");
		const trace = readTrace();
		expect(
			trace.filter((entry) => entry.args).map((entry) => entry.args),
		).toEqual([
			["root", "-g"],
			["install", "superharness@latest", "-g"],
		]);
		const install = trace[1];
		const sentinel = trace.find((entry) => entry.event === "sentinel");
		expect(sentinel).toMatchObject({
			pid: install?.ppid,
			options: { force: true, yes: true, platforms: "codex" },
		});
		rmSync(join(projectDir, ".superharness"), { recursive: true, force: true });
	});

	it("installs and restores skills for the five implemented distribution platforms", () => {
		const platforms = implementedPlatforms.join(",");
		const init = runCli(["init", "--platforms", platforms]);
		expect(init.status, init.stderr || init.stdout).toBe(0);
		expect(init.stdout).toContain("初始化完成");
		expectFlatInstallations();
		const guide = join(projectDir, ".superharness", "using-superharness.md");
		expect(readFileSync(guide, "utf-8")).toContain("name: using-superharness");
		const workflowPath = join(projectDir, ".superharness", "workflow.md");
		const installedSkill = join(
			projectDir,
			".agents",
			"skills",
			"superharness-subagent-driven-development",
			"SKILL.md",
		);
		const installedReviewer = join(
			projectDir,
			".codex",
			"agents",
			"task-reviewer.toml",
		);
		writeFileSync(
			workflowPath,
			"# stale workflow\nlegacy Full\ntasks[].commit\n",
		);
		writeFileSync(
			installedSkill,
			"legacy Full reviewer input only task directory\n",
		);
		writeFileSync(installedReviewer, "legacy reviewer contract\n");
		for (const path of [
			join(projectDir, ".claude", "commands", "superharness", "go"),
			join(projectDir, ".agents", "skills", "superharness-go"),
			join(projectDir, ".cursor", "skills", "superharness-go"),
			join(projectDir, ".qoder", "skills", "superharness-go"),
			guide,
		])
			rmSync(path, { recursive: true, force: true });
		const update = runCli(["update"]);
		expect(update.status, update.stderr || update.stdout).toBe(0);
		expect(update.stdout).toContain("update 完成");
		expectFlatInstallations();
		expect(readFileSync(guide, "utf-8")).toContain("name: using-superharness");
		expect(
			readFileSync(join(projectDir, ".superharness", "config.yaml"), "utf-8"),
		).toContain('superharnessVersion: "9.9.9"');
		const workflow = readFileSync(workflowPath, "utf-8");
		expect(workflow).toContain("N implementers + 1 two-axis review");
		expect(workflow).toContain("shell preflight");
		expect(workflow).not.toContain("superharness task review");
		expect(workflow).toContain("superharness task item {task-id} {n} start");
		expect(workflow).toContain("波后只跑 typecheck");
		expect(workflow).not.toContain("task batch");
		expect(workflow).not.toContain("legacy Full");
		expect(workflow).not.toContain("逐个检查 tasks[].commit");
		expect(readFileSync(installedSkill, "utf-8")).toContain("two-axis review");
		expect(readFileSync(installedSkill, "utf-8")).not.toContain(
			"only task directory",
		);
		expect(existsSync(installedReviewer)).toBe(false);
	});
});
