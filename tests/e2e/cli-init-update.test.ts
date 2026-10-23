import { spawn, spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const packageRoot = process.cwd();
const cliPath = join(packageRoot, "dist", "index.js");
const fixtureRoot = join(packageRoot, "tests", "e2e", "fixtures");
const fakeNpm = join(fixtureRoot, "fake-npm.mjs");
const legacyV1Update = join(fixtureRoot, "legacy-v1-update.mjs");
let tempRoot: string;
let binDir: string;
let globalRoot: string;
let tracePath: string;

function createProject(): string {
	const directory = mkdtempSync(join(tempRoot, "project-"));
	return directory;
}

function createLatestPackage(): string {
	const source = mkdtempSync(join(tempRoot, "latest-package-"));
	for (const entry of [
		"dist",
		"skills",
		"agents",
		"hooks",
		"spec-templates",
		"templates",
	]) {
		cpSync(join(packageRoot, entry), join(source, entry), { recursive: true });
	}
	for (const dependency of ["commander", "picocolors", "yaml"]) {
		cpSync(
			join(packageRoot, "node_modules", dependency),
			join(source, "node_modules", dependency),
			{ recursive: true },
		);
	}
	writeFileSync(
		join(source, "package.json"),
		JSON.stringify({
			name: "superharness",
			version: "9.9.9",
			type: "module",
		}),
	);
	return source;
}

function createFailingLatestPackage(): string {
	const source = createLatestPackage();
	const entryPath = join(source, "dist", "index.js");
	renameSync(entryPath, join(source, "dist", "index-real.js"));
	writeFileSync(
		entryPath,
		[
			'import { existsSync, writeFileSync } from "node:fs";',
			'import { join } from "node:path";',
			'const marker = join(process.cwd(), ".superharness", "handoff-failed-once");',
			'if (process.argv[2] === "__update-project" && !existsSync(marker)) {',
			'  writeFileSync(marker, "failed");',
			"  process.exit(7);",
			"}",
			'await import("./index-real.js");',
			"",
		].join("\n"),
	);
	return source;
}

interface RunCliOptions {
	latestPackage?: string;
	input?: string;
}

function runCli(
	projectDir: string,
	args: string[],
	options: RunCliOptions = {},
): import("node:child_process").SpawnSyncReturns<string> {
	// Build an old project fixture; init is no longer a public command.
	if (args[0] === "init") {
		const platforms = args[args.indexOf("--platforms") + 1] || "codex";
		mkdirSync(join(projectDir, ".superharness"), { recursive: true });
		writeFileSync(
			join(projectDir, ".superharness/config.yaml"),
			`project:\n  name: fixture\nplatforms:\n${platforms
				.split(",")
				.map((platform) => `  - ${platform}`)
				.join("\n")}\nruntime:\n  schema_version: 3\n`,
		);
		const installed = runCli(projectDir, [
			"skills",
			"add",
			"batch-grill-me,implement,implementation-review",
			"--agent",
			platforms
				.split(",")
				.filter((platform) => platform !== "unsupported-host")
				.join(","),
			"--project",
			"--yes",
		]);
		if (installed.status !== 0) return installed;
		return runCli(projectDir, ["__update-project", "--yes"]);
	}
	const effective =
		args[0] === "update" ? ["__update-project", ...args.slice(1)] : args;
	return spawnSync(process.execPath, [cliPath, ...effective], {
		cwd: projectDir,
		encoding: "utf-8",
		input: options.input,
		env: {
			...process.env,
			PATH: `${binDir}:${process.env.PATH}`,
			FAKE_NPM_GLOBAL_ROOT: globalRoot,
			FAKE_NPM_LATEST_PACKAGE: options.latestPackage ?? createLatestPackage(),
			FAKE_NPM_TRACE: tracePath,
			SUPERHARNESS_HOME: join(tempRoot, "state"),
			SUPERHARNESS_USER_HOME: join(tempRoot, "user"),
		},
	});
}

function runLegacyV1Update(
	projectDir: string,
	latestPackage: string,
	legacyVersion = "2.2.0",
) {
	return spawnSync(process.execPath, [legacyV1Update, "--yes"], {
		cwd: projectDir,
		encoding: "utf-8",
		env: {
			...process.env,
			PATH: `${binDir}:${process.env.PATH}`,
			FAKE_NPM_GLOBAL_ROOT: globalRoot,
			FAKE_NPM_LATEST_PACKAGE: latestPackage,
			FAKE_NPM_TRACE: tracePath,
			SUPERHARNESS_HOME: join(tempRoot, "state"),
			SUPERHARNESS_USER_HOME: join(tempRoot, "user"),
			LEGACY_CLI_VERSION: legacyVersion,
		},
	});
}

function runInstalledCli(
	projectDir: string,
	args: string[],
	latestPackage: string,
) {
	const installedCli = join(globalRoot, "superharness", "dist", "index.js");
	return spawnSync(
		process.execPath,
		[
			installedCli,
			...(args[0] === "update" ? ["__update-project", ...args.slice(1)] : args),
		],
		{
			cwd: projectDir,
			encoding: "utf-8",
			env: {
				...process.env,
				PATH: `${binDir}:${process.env.PATH}`,
				FAKE_NPM_GLOBAL_ROOT: globalRoot,
				FAKE_NPM_LATEST_PACKAGE: latestPackage,
				FAKE_NPM_TRACE: tracePath,
				SUPERHARNESS_HOME: join(tempRoot, "state"),
				SUPERHARNESS_USER_HOME: join(tempRoot, "user"),
			},
		},
	);
}

interface HookExecutionResult {
	code: number | null;
	stderr: string;
	stdout: string;
}

function executeInstalledHook(
	hookPath: string,
	projectDir: string,
): Promise<HookExecutionResult> {
	const platform = hookPath.includes("/.claude/")
		? "claude-code"
		: hookPath.includes("/.codex/")
			? "codex"
			: hookPath.includes("/.cursor/")
				? "cursor"
				: hookPath.includes("/.qoder/")
					? "qoder"
					: "unsupported-host";
	const args =
		hookPath.endsWith("telemetry-stop.js") ||
		hookPath.endsWith("skill-invocation.js")
			? ["--platform", platform]
			: [];
	const excludedEnvironment = new Set([
		"VITEST",
		"CLAUDE_NON_INTERACTIVE",
		"CURSOR_PROJECT_DIR",
		"CURSOR_VERSION",
		"SUPERHARNESS_HOOKS",
	]);
	const env = Object.fromEntries(
		Object.entries(process.env).filter(
			([name]) => !excludedEnvironment.has(name),
		),
	);
	env.SUPERHARNESS_STATE_DIR = join(projectDir, ".superharness", "hook-state");

	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [hookPath, ...args], {
			cwd: projectDir,
			env,
			stdio: ["pipe", "pipe", "pipe"],
		});
		let stderr = "";
		let stdout = "";
		child.stderr.setEncoding("utf-8");
		child.stdout.setEncoding("utf-8");
		child.stderr.on("data", (chunk) => {
			stderr += chunk;
		});
		child.stdout.on("data", (chunk) => {
			stdout += chunk;
		});
		child.once("error", reject);
		child.once("close", (code) => resolve({ code, stderr, stdout }));
		child.stdin.end(
			JSON.stringify({
				cwd: projectDir,
				hook_event_name: "SuperharnessHookSmoke",
				prompt: "hook self-containment smoke test",
				session_id: `hook-smoke-${platform}`,
				tool_input: { skill: "superharness:using-superharness" },
				tool_name: "Skill",
				tool_use_id: `tool-${platform}`,
				transcript_path: join(projectDir, "missing-transcript.jsonl"),
			}),
		);
	});
}

beforeAll(() => {
	tempRoot = mkdtempSync(join(tmpdir(), "superharness-cli-e2e-"));
	binDir = join(tempRoot, "bin");
	globalRoot = join(tempRoot, "global");
	tracePath = join(tempRoot, "npm-trace.jsonl");
	mkdirSync(binDir);
	cpSync(fakeNpm, join(binDir, "npm.mjs"));
	writeFileSync(
		join(binDir, "npm"),
		`#!/bin/sh\nexec "${process.execPath}" "${join(binDir, "npm.mjs")}" "$@"\n`,
	);
	chmodSync(join(binDir, "npm"), 0o755);
});

afterAll(() => rmSync(tempRoot, { recursive: true, force: true }));

describe("built CLI 4.0 lifecycle", () => {
	it("upgrades a v1 loader project to the current runtime in one command", () => {
		const projectDir = createProject();
		const shDir = join(projectDir, ".superharness");
		mkdirSync(shDir);
		writeFileSync(
			join(shDir, "config.yaml"),
			[
				"project:",
				"  name: legacy-v1",
				"platforms:",
				"  - codex",
				"qa:",
				"  services: []",
				"_meta:",
				'  superharnessVersion: "2.2.0"',
				"",
			].join("\n"),
		);
		writeFileSync(join(shDir, "workflow.md"), "# legacy workflow\n");
		const legacySkillDirs = [join(projectDir, ".qoder", "skills")];
		for (const skillsDir of legacySkillDirs) {
			for (const name of ["go", "to-prd"]) {
				const prefixedName = `superharness-${name}`;
				mkdirSync(join(skillsDir, prefixedName), { recursive: true });
				writeFileSync(
					join(skillsDir, prefixedName, "SKILL.md"),
					`---\nname: ${prefixedName}\n---\nlegacy\n`,
				);
			}
			for (const name of ["fix", "go", "my-own-skill"]) {
				mkdirSync(join(skillsDir, name), { recursive: true });
				writeFileSync(
					join(skillsDir, name, "SKILL.md"),
					`---\nname: ${name}\n---\nlegacy\n`,
				);
			}
		}

		const result = runLegacyV1Update(projectDir, createLatestPackage());

		expect(result.status, result.stderr || result.stdout).toBe(0);
		const output = `${result.stdout}${result.stderr}`;
		expect(output).toContain("CLI 已升级: 2.2.0 → 9.9.9");
		expect(output).toContain("update 完成!");
		expect(output).not.toContain("协议不兼容");
		expect(existsSync(join(shDir, "workflow.md"))).toBe(false);
		expect(
			existsSync(join(shDir, "migrations", "3.0", "migration-marker.json")),
		).toBe(true);
		const config = parseYaml(
			readFileSync(join(shDir, "config.yaml"), "utf-8"),
		) as Record<string, unknown>;
		expect(config).not.toHaveProperty("qa");
		for (const skillsDir of legacySkillDirs) {
			for (const name of ["go", "to-prd"]) {
				expect(existsSync(join(skillsDir, `superharness-${name}`))).toBe(false);
			}
			for (const name of ["fix", "go", "my-own-skill"]) {
				expect(
					readFileSync(join(skillsDir, name, "SKILL.md"), "utf-8"),
				).toContain("legacy");
			}
		}
	});

	it("lets the v1 loader record a failed update and succeeds from the installed CLI on rerun", () => {
		const projectDir = createProject();
		const initialized = runCli(projectDir, ["init", "--platforms", "codex"]);
		expect(initialized.status, initialized.stderr || initialized.stdout).toBe(
			0,
		);

		const failed = runLegacyV1Update(
			projectDir,
			createFailingLatestPackage(),
			"2.3.0",
		);

		expect(failed.status).toBe(1);
		expect(`${failed.stdout}${failed.stderr}`).toContain(
			"项目更新失败（退出码 7）",
		);
		const pendingPath = join(
			projectDir,
			".superharness",
			"telemetry",
			"pending-events.jsonl",
		);
		const pendingEvents = readFileSync(pendingPath, "utf-8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as { detail: string });
		expect(
			pendingEvents.filter((event) => event.detail.includes("outcome=failure")),
		).toHaveLength(1);

		const repeated = runInstalledCli(
			projectDir,
			["update"],
			createLatestPackage(),
		);
		expect(repeated.status, repeated.stderr || repeated.stdout).toBe(0);
		expect(`${repeated.stdout}${repeated.stderr}`).toContain("update 完成!");
	});

	it("preserves installed skills during project refresh without workflow or QA config", () => {
		const projectDir = createProject();
		const result = runCli(projectDir, [
			"init",
			"--platforms",
			"claude-code,codex,cursor,qoder",
		]);

		expect(result.status, result.stderr || result.stdout).toBe(0);
		expect(
			existsSync(
				join(projectDir, ".agents", "skills", "superharness-implement"),
			),
		).toBe(true);
		expect(
			existsSync(
				join(
					projectDir,
					".claude",
					"skills",
					"superharness-implementation-review",
					"SKILL.md",
				),
			),
		).toBe(true);
		expect(
			existsSync(
				join(projectDir, ".cursor", "skills", "superharness-unavailable"),
			),
		).toBe(false);
		expect(
			existsSync(
				join(
					projectDir,
					".unsupported_host",
					"skills",
					"superharness-unavailable",
				),
			),
		).toBe(false);
		expect(
			existsSync(
				join(
					projectDir,
					".agents",
					"skills",
					"superharness-implementation-review",
				),
			),
		).toBe(true);
		expect(
			existsSync(
				join(
					projectDir,
					".agents",
					"skills",
					"superharness-implementation-review",
				),
			),
		).toBe(true);
		expect(existsSync(join(projectDir, ".superharness", "workflow.md"))).toBe(
			false,
		);
		const config = parseYaml(
			readFileSync(join(projectDir, ".superharness", "config.yaml"), "utf-8"),
		) as Record<string, unknown>;
		expect(config).toMatchObject({ runtime: { schema_version: 3 } });
		expect(config).not.toHaveProperty("qa");
	});

	it("runs every installed hook without host project dependencies", async () => {
		const projectDir = createProject();
		const initialized = runCli(projectDir, [
			"init",
			"--platforms",
			"claude-code,codex,cursor,qoder",
		]);
		expect(initialized.status, initialized.stderr || initialized.stdout).toBe(
			0,
		);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(
			configPath,
			readFileSync(configPath, "utf-8").replace(
				"telemetry:\n  enabled: true",
				"telemetry:\n  enabled: false",
			),
		);

		expect(existsSync(join(projectDir, "node_modules"))).toBe(false);
		const hookDirectories = [
			join(projectDir, ".claude", "hooks"),
			join(projectDir, ".codex", "hooks"),
			join(projectDir, ".cursor", "hooks"),
			join(projectDir, ".qoder", "hooks"),
		];
		const hookPaths = hookDirectories.flatMap((directory) =>
			readdirSync(directory)
				.filter((entry) => entry.endsWith(".js"))
				.map((entry) => join(directory, entry)),
		);
		expect(hookPaths.length).toBeGreaterThan(0);
		for (const hookPath of hookPaths) {
			const result = await executeInstalledHook(hookPath, projectDir);
			expect(result.code, `${hookPath}: ${result.stderr}`).toBe(0);
			if (hookPath.endsWith("session-start.js")) {
				const payload = JSON.parse(result.stdout);
				const context =
					payload.additional_context ??
					payload.hookSpecificOutput.additionalContext;
				const index = context
					.split("<!-- capability-index:begin -->")[1]
					?.split("<!-- capability-index:end -->")[0];
				expect(index).toBeDefined();
				for (const name of [
					"batch-grill-me",
					"learn",
					"test-driven-development",
					"implementation-review",
					"adversarial-review",
				]) {
					expect(index).toContain(`\`${name}\``);
				}
				for (const name of [
					"unavailable-capability",
					"other-unavailable-capability",
					"tech-spec-html",
					"draw-tech-svg",
					"writing-self-test",
				]) {
					expect(index).not.toContain(`\`${name}\``);
				}
			}
		}
		expect(
			readFileSync(join(projectDir, ".superharness", "trace.jsonl"), "utf-8"),
		).toContain('"event":"user:prompt"');
	});

	it("prompts before force-migrating active 2.x tasks and reconciles idempotently", () => {
		const projectDir = createProject();
		const shDir = join(projectDir, ".superharness");
		mkdirSync(join(shDir, "tasks", "active"), { recursive: true });
		writeFileSync(
			join(shDir, "config.yaml"),
			[
				"project:",
				"  name: legacy",
				"platforms:",
				"  - codex",
				"qa:",
				"  services: []",
				"custom:",
				"  keep: true",
				"_meta:",
				'  superharnessVersion: "2.3.0"',
				"",
			].join("\n"),
		);
		writeFileSync(join(shDir, "workflow.md"), "# customized workflow\n");
		writeFileSync(
			join(shDir, "tasks", "active", "task.json"),
			'{"title":"Active","phase":"implement","status":"in_progress"}\n',
		);

		const prompted = runCli(projectDir, ["update"], { input: "y\n" });
		expect(prompted.status, prompted.stderr || prompted.stdout).toBe(0);
		expect(`${prompted.stdout}${prompted.stderr}`).toContain(
			"存在未结束的 2.x task",
		);
		expect(existsSync(join(shDir, "workflow.md"))).toBe(false);
		const markerPath = join(
			shDir,
			"migrations",
			"3.0",
			"migration-marker.json",
		);
		expect(existsSync(markerPath)).toBe(true);
		const marker = readFileSync(markerPath, "utf-8");
		const config = parseYaml(
			readFileSync(join(shDir, "config.yaml"), "utf-8"),
		) as Record<string, unknown>;
		expect(config).toMatchObject({ custom: { keep: true } });
		expect(config).not.toHaveProperty("qa");

		const repeat = runCli(projectDir, ["update"]);
		expect(repeat.status, repeat.stderr || repeat.stdout).toBe(0);
		expect(readFileSync(markerPath, "utf-8")).toBe(marker);
		expect(existsSync(join(shDir, "workflow.md"))).toBe(false);
	});
});

it.each(["global", "project"])(
	"public update upgrades npm and refreshes %s skills through the installed CLI",
	(scope) => {
		const project = createProject();
		const latest = createLatestPackage();
		const handoff = join(latest, "dist/index.js");
		renameSync(handoff, join(latest, "dist/index-real.js"));
		writeFileSync(
			handoff,
			`import {writeFileSync} from "node:fs"; writeFileSync(process.env.UPDATE_ARGV, JSON.stringify(process.argv.slice(2))); await import("./index-real.js");`,
		);
		const argvPath = join(project, "update-argv.json");
		const install = runCli(project, [
			"skills",
			"add",
			"batch-grill-me",
			"--agent",
			"codex,qoder",
			...(scope === "project" ? ["--project", project] : []),
			"--yes",
		]);
		expect(install.status, install.stderr).toBe(0);
		const result = spawnSync(
			process.execPath,
			[
				cliPath,
				"update",
				...(scope === "project" ? ["--project", project] : []),
				"--agent",
				"codex",
				"--agent",
				"qoder",
				"--yes",
			],
			{
				cwd: project,
				encoding: "utf8",
				env: {
					...process.env,
					PATH: `${binDir}:${process.env.PATH}`,
					FAKE_NPM_GLOBAL_ROOT: globalRoot,
					FAKE_NPM_LATEST_PACKAGE: latest,
					FAKE_NPM_TRACE: tracePath,
					UPDATE_ARGV: argvPath,
					SUPERHARNESS_HOME: join(tempRoot, "state"),
					SUPERHARNESS_USER_HOME: join(tempRoot, "user"),
				},
			},
		);
		expect(result.status, result.stderr).toBe(0);
		expect(JSON.parse(readFileSync(argvPath, "utf8"))).toEqual([
			"skills",
			"update",
			...(scope === "project" ? ["--project", project] : []),
			"--agent",
			"codex",
			"--agent",
			"qoder",
			"--yes",
		]);
		const trace = readFileSync(tracePath, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(trace.at(-2).args).toEqual([
			"install",
			"--global",
			"superharness@latest",
			"--registry=https://registry.npmjs.org",
		]);
		expect(trace.at(-1).args).toEqual(["root", "--global"]);
		const manifest = JSON.parse(
			readFileSync(
				scope === "project"
					? join(project, ".superharness/skills.json")
					: join(tempRoot, "state/global-skills.json"),
				"utf8",
			),
		);
		expect(
			manifest.skills.every(
				(skill: { version: string }) => skill.version === "9.9.9",
			),
		).toBe(true);
	},
);

it("public update preserves installed skills when npm fails", () => {
	const project = createProject();
	const installed = runCli(project, [
		"skills",
		"add",
		"batch-grill-me",
		"--agent",
		"codex",
		"--project",
		project,
		"--yes",
	]);
	expect(installed.status, installed.stderr).toBe(0);
	const manifestPath = join(project, ".superharness/skills.json");
	const before = readFileSync(manifestPath, "utf8");
	const result = spawnSync(
		process.execPath,
		[cliPath, "update", "--project", project, "--yes"],
		{
			cwd: project,
			encoding: "utf8",
			env: {
				...process.env,
				PATH: `${binDir}:${process.env.PATH}`,
				FAKE_NPM_GLOBAL_ROOT: globalRoot,
				FAKE_NPM_LATEST_PACKAGE: createLatestPackage(),
				FAKE_NPM_TRACE: tracePath,
				FAKE_NPM_FAIL_INSTALL: "42",
				SUPERHARNESS_HOME: join(tempRoot, "state"),
				SUPERHARNESS_USER_HOME: join(tempRoot, "user"),
			},
		},
	);
	expect(result.status).toBe(42);
	expect(readFileSync(manifestPath, "utf8")).toBe(before);
});
