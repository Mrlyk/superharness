import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initCommand } from "../../../src/commands/init.js";
import {
	PROJECT_UPDATE_API_VERSION,
	runProjectUpdate,
} from "../../../src/internal/update-project.js";
import { readPlatforms } from "../../../src/utils/meta.js";

const WORKFLOW_TEMPLATE = readFileSync(
	fileURLToPath(new URL("../../../templates/workflow.md.hbs", import.meta.url)),
	"utf-8",
);

interface ExitError extends Error {
	code: number;
}

function makeExitMock() {
	return vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
		const error = new Error(`__exit__:${code ?? 0}`) as ExitError;
		error.code = code ?? 0;
		throw error;
	}) as never);
}

describe("runProjectUpdate", () => {
	let projectDir: string;
	let originalCwd: string;
	let logSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		originalCwd = process.cwd();
		projectDir = mkdtempSync(join(tmpdir(), "sh-update-project-"));
		process.chdir(projectDir);
		logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		process.chdir(originalCwd);
		rmSync(projectDir, { recursive: true, force: true });
		logSpy.mockRestore();
	});

	it("preserves user files while refreshing configured platforms and metadata", async () => {
		await initCommand.parseAsync(["node", "init", "--platforms", "codex"]);
		logSpy.mockClear();
		const specPath = join(projectDir, ".superharness", "spec", "MY_SPEC.md");
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(specPath, "# user specification");
		writeFileSync(
			configPath,
			`${readFileSync(configPath, "utf-8").replace("mode: on-demand", "mode: off")}# user marker\n`,
		);

		await runProjectUpdate({ force: false, yes: false });

		expect(PROJECT_UPDATE_API_VERSION).toBe(1);
		expect(readFileSync(specPath, "utf-8")).toBe("# user specification");
		expect(readFileSync(configPath, "utf-8")).toContain("# user marker");
		expect(readFileSync(configPath, "utf-8")).toContain("mode: off");
		expect(existsSync(join(projectDir, ".agents", "skills"))).toBe(true);
		expect(readFileSync(configPath, "utf-8")).toMatch(
			/_meta:\n\s+superharnessVersion: "2\.2\.0"/,
		);
		const messages = logSpy.mock.calls.map(([message]) => String(message));
		expect(
			messages.some((message) =>
				message.includes("[superharness] update 完成!"),
			),
		).toBe(true);
	});

	it("prefixes force-overwrite details and skipped-user-file details", async () => {
		await initCommand.parseAsync(["node", "init", "--platforms", "codex"]);
		logSpy.mockClear();

		await runProjectUpdate({ force: false, yes: false });
		await runProjectUpdate({ force: true, yes: true });

		for (const [message] of logSpy.mock.calls) {
			const line = String(message).trim();
			if (line) expect(line).toContain("[superharness]");
		}
	});

	it("overwrites user spec and config with --force --yes", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const specPath = join(projectDir, ".superharness", "spec", "MY_SPEC.md");
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(specPath, "# user specification");
		writeFileSync(configPath, "# user config\n");

		await runProjectUpdate({ force: true, yes: true });

		expect(existsSync(specPath)).toBe(false);
		const config = readFileSync(configPath, "utf-8");
		expect(config).toContain("project:");
		expect(config).toContain("platforms:");
		expect(config).not.toContain("max_parallel_agents");
	});

	it("falls back to Codex when force update cannot detect a platform", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(configPath, "project:\n  name: missing-platform\n");
		rmSync(join(projectDir, ".agents"), { recursive: true, force: true });
		rmSync(join(projectDir, ".codex"), { recursive: true, force: true });

		await runProjectUpdate({ force: true, yes: true });

		expect(readPlatforms(configPath)).toEqual(["codex"]);
	});

	it("rejects an invalid requested platform before writing managed artifacts", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"claude-code",
		]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		const beforeInvalidRequest = readFileSync(configPath, "utf-8");
		const exitMock = makeExitMock();
		try {
			await expect(
				runProjectUpdate({ force: false, yes: false, platforms: "bogus" }),
			).rejects.toMatchObject({ code: 1 });
		} finally {
			exitMock.mockRestore();
		}
		expect(readFileSync(configPath, "utf-8")).toBe(beforeInvalidRequest);
		expect(existsSync(join(projectDir, ".agents", "skills"))).toBe(false);
		expect(existsSync(join(projectDir, ".codex", "hooks.json"))).toBe(false);
	});

	it("merges requested platforms without duplicates on repeated updates", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");

		await runProjectUpdate({ force: false, yes: false, platforms: "codex" });
		await runProjectUpdate({ force: false, yes: false, platforms: "codex" });

		expect(readPlatforms(configPath)).toEqual(["codex"]);
		expect(existsSync(join(projectDir, ".agents", "skills"))).toBe(true);
		expect(existsSync(join(projectDir, ".codex", "hooks.json"))).toBe(true);
	});

	it("completes runtime ignores and removes legacy state", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const shDir = join(projectDir, ".superharness");
		const gitignorePath = join(shDir, ".gitignore");
		const legacyStatePath = join(shDir, ".ralph-state.json");
		writeFileSync(gitignorePath, "workspace/\n");
		writeFileSync(legacyStatePath, "{}");

		await runProjectUpdate({ force: false, yes: false });

		const gitignore = readFileSync(gitignorePath, "utf-8");
		for (const entry of [
			"trace.jsonl",
			"trace.archive/",
			"learn-state.json",
			"learn-summarizer.lock/",
		])
			expect(gitignore).toContain(entry);
		expect(existsSync(legacyStatePath)).toBe(false);
	});

	it("injects telemetry defaults when config.yaml lacks the block", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		const stripped = readFileSync(configPath, "utf-8").replace(
			/(^|\n)telemetry:\n(?:[ \t]+.*\n?|[ \t]*#.*\n?)*/,
			"$1",
		);
		writeFileSync(configPath, stripped);

		await runProjectUpdate({ force: false, yes: false });

		const updated = readFileSync(configPath, "utf-8");
		expect(updated).toContain("telemetry:\n  enabled: false");
		expect(updated).toContain("endpoint: ");
		expect(updated.indexOf("telemetry:")).toBeLessThan(
			updated.indexOf("_meta:"),
		);
	});

	it("keeps an existing telemetry block untouched on update", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(
			configPath,
			readFileSync(configPath, "utf-8").replace(
				"telemetry:\n  enabled: false",
				"telemetry:\n  enabled: true",
			),
		);

		await runProjectUpdate({ force: false, yes: false });

		expect(readFileSync(configPath, "utf-8")).toContain(
			"telemetry:\n  enabled: true",
		);
	});

	it("overwrites a hand-edited workflow with the rendered template", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const shDir = join(projectDir, ".superharness");
		const workflowPath = join(shDir, "workflow.md");
		writeFileSync(
			workflowPath,
			"# user workflow\n\n## Development Flow\n\n" +
				"<!-- [superharness-managed:workflow-states:start] -->\n" +
				"<!-- [workflow-state:plan]\n- [required] stale\n-->\n" +
				"<!-- [superharness-managed:workflow-states:end] -->\n\n# user suffix\n",
		);

		await runProjectUpdate({ force: false, yes: false });
		const afterFirst = readFileSync(workflowPath, "utf-8");
		const fullCheck = afterFirst.slice(
			afterFirst.indexOf("<!-- [workflow-state:check]"),
			afterFirst.indexOf("<!-- [workflow-state:complete]"),
		);
		await runProjectUpdate({ force: false, yes: false });

		expect(afterFirst).toBe(
			WORKFLOW_TEMPLATE.replaceAll("{{projectName}}", basename(projectDir)),
		);
		expect(afterFirst).not.toContain("# user suffix");
		expect(afterFirst).not.toContain("[required] stale");
		expect(afterFirst).toContain("N implementers + 1 two-axis review");
		expect(fullCheck).toContain("shell preflight");
		expect(fullCheck).toContain("Spec 轴");
		expect(fullCheck).toContain("Standards 轴");
		expect(fullCheck).not.toContain("task review");
		expect(fullCheck).not.toContain("task-reviewer");
		expect(fullCheck.indexOf("shell preflight")).toBeLessThan(
			fullCheck.indexOf("Spec 轴"),
		);
		expect(afterFirst).toContain("superharness task item {task-id} {n} start");
		expect(afterFirst).toContain("git commit --only");
		expect(afterFirst).not.toContain("superharness task batch");
		expect(afterFirst).not.toContain("ready_to_integrate");
		expect(afterFirst).not.toContain("capacity=1 Full DAG");
		expect(afterFirst).not.toContain("legacy Full");
		expect(afterFirst).not.toContain("逐个检查 tasks[].commit");
		expect(afterFirst).not.toContain("same-wave/dependency");
		expect(readFileSync(workflowPath, "utf-8")).toBe(afterFirst);
		expect(existsSync(`${workflowPath}.bak`)).toBe(false);
	});

	it("renders workflow with the configured project name from a nested worktree", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(
			configPath,
			readFileSync(configPath, "utf-8").replace(
				/project:\n {2}name: .*/,
				"project:\n  name: stable-superharness",
			),
		);

		await runProjectUpdate({ force: false, yes: false });

		expect(
			readFileSync(join(projectDir, ".superharness", "workflow.md"), "utf-8"),
		).toMatch(/^# stable-superharness Workflow/);
	});

	it("keeps workflow out of the skipped-user-file and force-overwrite notices", async () => {
		await initCommand.parseAsync(["node", "init"]);
		logSpy.mockClear();

		await runProjectUpdate({ force: false, yes: false });
		// 跳过清单每项带 ⏭ 标记，force 确认清单每项带两空格加短横的缩进
		const skipList = logSpy.mock.calls
			.map(([message]) => String(message))
			.filter((line) => line.includes("⏭"))
			.join("\n");
		logSpy.mockClear();
		await runProjectUpdate({ force: true, yes: true });
		const forceList = logSpy.mock.calls
			.map(([message]) => String(message))
			.filter((line) => line.includes("  - "))
			.join("\n");

		expect(skipList).toContain("config.yaml");
		expect(skipList).not.toContain("workflow.md");
		expect(forceList).toContain("config.yaml");
		expect(forceList).toContain("worktree.yaml");
		expect(forceList).not.toContain("workflow.md");
	});

	it("detects Codex from its legacy marker and refreshes metadata", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		const beforeConfig = readFileSync(configPath, "utf-8").replace(
			/platforms:\n(?:[ \t]+-[^\n]*\n?)+/,
			"",
		);
		writeFileSync(configPath, beforeConfig);
		mkdirSync(join(projectDir, ".agents", "skills"), { recursive: true });
		const beforeTimestamp = beforeConfig.match(/lastUpdatedAt: "(.+?)"/)?.[1];

		await new Promise((resolve) => setTimeout(resolve, 5));
		await runProjectUpdate({ force: false, yes: false });

		expect(existsSync(join(projectDir, ".codex", "hooks.json"))).toBe(true);
		const afterTimestamp = readFileSync(configPath, "utf-8").match(
			/lastUpdatedAt: "(.+?)"/,
		)?.[1];
		expect(afterTimestamp).toBeTruthy();
		expect(afterTimestamp).not.toBe(beforeTimestamp);
	});

	it("warns and ignores invalid platform names stored in config", async () => {
		await initCommand.parseAsync(["node", "init"]);
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(
			configPath,
			readFileSync(configPath, "utf-8").replace(
				/platforms:\n(?:[ \t]+-[^\n]*\n?)+/,
				"platforms:\n  - claude-code\n  - claude_code_typo\n",
			),
		);
		logSpy.mockClear();

		await runProjectUpdate({ force: false, yes: false });

		expect(
			existsSync(join(projectDir, ".claude", "commands", "superharness")),
		).toBe(true);
		expect(
			logSpy.mock.calls.map(([message]) => String(message)).join("\n"),
		).toContain("claude_code_typo");
	});
});
