import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT_PATH = fileURLToPath(
	new URL(
		"../../../skills/delivery/to-coder/scripts/collect-metrics.mjs",
		import.meta.url,
	),
);

let repoDir: string;
let taskDir: string;
let workDir: string;

function git(args: string[], env?: Record<string, string>) {
	execFileSync("git", ["-C", repoDir, ...args], {
		env: { ...process.env, ...env },
	});
}

function commit(
	files: Record<string, string>,
	message: string,
	isoDate: string,
): string {
	for (const [path, content] of Object.entries(files)) {
		const fullPath = join(repoDir, path);
		mkdirSync(join(fullPath, ".."), { recursive: true });
		writeFileSync(fullPath, content);
	}
	git(["add", "-A"]);
	git(["commit", "-m", message], {
		GIT_AUTHOR_DATE: isoDate,
		GIT_COMMITTER_DATE: isoDate,
	});
	return execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
		encoding: "utf-8",
	}).trim();
}

function runScript(args: string[]) {
	return spawnSync("node", [SCRIPT_PATH, ...args, "--repo", repoDir], {
		encoding: "utf-8",
	});
}

function writeTaskJson(content: unknown) {
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify(content, null, "\t"),
	);
}

function writeTrace(lines: unknown[]) {
	writeFileSync(
		join(taskDir, "trace.jsonl"),
		`${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
	);
}

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), "to-coder-metrics-"));
	repoDir = join(workDir, "repo");
	mkdirSync(repoDir, { recursive: true });
	git(["init", "-q", "-b", "main"]);
	git(["config", "user.email", "test@example.com"]);
	git(["config", "user.name", "Test"]);
	taskDir = join(workDir, "task");
	mkdirSync(taskDir, { recursive: true });
});

afterEach(() => {
	rmSync(workDir, { recursive: true, force: true });
});

describe("collect-metrics.mjs", () => {
	it("对完整证据任务输出聚合、时间线与并行度指标", () => {
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-01T09:00:00Z",
		);
		const commit1 = commit(
			{ "src/a.js": "a\n" },
			"item1",
			"2026-07-01T09:40:00Z",
		);
		const commit2 = commit(
			{
				"src/b.js": "b\n",
				".superharness/tasks/x/prd.md": "excluded evidence\n",
			},
			"item2",
			"2026-07-01T10:30:00Z",
		);

		writeTaskJson({
			name: "fixture",
			title: "Fixture Task",
			profile: "full",
			status: "completed",
			implementation: { base_sha: baseSha },
			tasks: [
				{
					id: 1,
					name: "item 1",
					status: "completed",
					commit: commit1,
					repo: ".",
				},
				{ id: 2, name: "item 2", status: "completed", commit: commit2 },
			],
			created_at: "2026-07-01T09:00:00Z",
			updated_at: "2026-07-01T10:30:00Z",
		});

		writeTrace([
			{
				ts: "2026-07-01T09:00:00Z",
				phase: "plan",
				event: "workflow:start",
			},
			{
				ts: "2026-07-01T09:05:00Z",
				phase: "implement",
				event: "task:transition",
				from: "plan",
				to: "implement",
			},
			{
				ts: "2026-07-01T09:10:00Z",
				phase: "implement",
				event: "implement:status",
			},
			{
				ts: "2026-07-01T09:15:00Z",
				event: "task-reviewer:start",
				shard_id: "api",
				round: 1,
			},
			{
				ts: "2026-07-01T09:20:00Z",
				event: "task-reviewer:start",
				shard_id: "web",
				round: 1,
			},
			{
				ts: "2026-07-01T09:30:00Z",
				event: "task-reviewer:verdict",
				shard_id: "api",
				round: 1,
				status: "PASS",
			},
			{
				ts: "2026-07-01T09:35:00Z",
				event: "task-reviewer:verdict",
				shard_id: "web",
				round: 1,
				status: "PASS",
			},
			{
				ts: "2026-07-01T09:16:00Z",
				event: "fix-group:start",
				fix_group: "api",
				round: 1,
			},
			{
				ts: "2026-07-01T09:26:00Z",
				event: "fix-group:result",
				fix_group: "api",
				round: 1,
				status: "PASS",
			},
			{
				ts: "2026-07-01T09:36:00Z",
				event: "verification:result",
				repository: "api",
				status: "PASS",
			},
			{
				ts: "2026-07-01T09:45:00Z",
				phase: "implement",
				event: "implement:start",
				task: 2,
			},
		]);

		const result = runScript([taskDir]);
		expect(result.status).toBe(0);
		const json = JSON.parse(result.stdout);
		expect(json.schema).toBe("to-coder-metrics/1");
		expect(json.totals).toMatchObject({
			commits: 2,
			task_items: 2,
			insertions: 2,
			files_changed: 2,
			active_minutes: 90,
		});
		expect(json.task_items).toHaveLength(2);
		expect(json.task_items[0]).toMatchObject({
			commit: commit1,
			insertions: 1,
			duration_source: "commit-boundary",
			active_minutes: 35,
		});
		expect(json.task_items[1].active_minutes).toBe(50);
		expect(json.totals.phase_minutes).toEqual({
			plan: 5,
			implement: 85,
			check: 0,
			qa: 0,
		});
		expect(json.performance.parallelism).toMatchObject({
			wall_minutes: 20,
			agent_minutes: 40,
			review_shards: 2,
			fix_groups: 1,
			final_gates: { api: 1 },
		});
	});

	it("跨仓库 item 计入行数、总量与 commit-boundary 时长", () => {
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-01T09:00:00Z",
		);
		const commit1 = commit(
			{ "src/a.js": "a\n" },
			"item1",
			"2026-07-01T09:20:00Z",
		);
		const siblingDir = join(workDir, "sibling");
		mkdirSync(siblingDir, { recursive: true });
		const siblingGit = (args: string[], env?: Record<string, string>) =>
			execFileSync("git", ["-C", siblingDir, ...args], {
				env: { ...process.env, ...env },
			});
		siblingGit(["init", "-q", "-b", "main"]);
		siblingGit(["config", "user.email", "test@example.com"]);
		siblingGit(["config", "user.name", "Test"]);
		writeFileSync(join(siblingDir, "svc.py"), "a\nb\nc\n");
		siblingGit(["add", "-A"]);
		siblingGit(["commit", "-m", "cross item"], {
			GIT_AUTHOR_DATE: "2026-07-01T09:40:00Z",
			GIT_COMMITTER_DATE: "2026-07-01T09:40:00Z",
		});
		const crossSha = execFileSync(
			"git",
			["-C", siblingDir, "rev-parse", "HEAD"],
			{ encoding: "utf-8" },
		).trim();

		writeTaskJson({
			name: "fixture",
			profile: "full",
			status: "completed",
			implementation: { base_sha: baseSha },
			tasks: [
				{ id: 1, name: "item 1", status: "completed", commit: commit1 },
				{
					id: 2,
					name: "item 2 cross",
					status: "completed",
					commit: crossSha,
					repo: siblingDir,
				},
			],
			created_at: "2026-07-01T09:00:00Z",
			updated_at: "2026-07-01T09:40:00Z",
		});
		writeTrace([
			{
				ts: "2026-07-01T09:00:00Z",
				phase: "implement",
				event: "workflow:start",
			},
		]);

		const result = runScript([taskDir]);
		expect(result.status).toBe(0);
		const json = JSON.parse(result.stdout);
		expect(json.task_items[1]).toMatchObject({
			insertions: 3,
			files_changed: 1,
			duration_source: "commit-boundary",
			active_minutes: 20,
		});
		expect(json.totals).toMatchObject({
			insertions: 4,
			files_changed: 2,
			commits: 2,
		});
	});

	it("目录缺失或 task.json 缺失时失败且 stdout 为空", () => {
		const missing = join(workDir, "does-not-exist");
		const missingResult = runScript([missing]);
		expect(missingResult.status).toBe(1);
		expect(missingResult.stdout).toBe("");
		expect(missingResult.stderr.trim().length).toBeGreaterThan(0);

		const emptyTaskDir = join(workDir, "empty-task");
		mkdirSync(emptyTaskDir, { recursive: true });
		const emptyResult = runScript([emptyTaskDir]);
		expect(emptyResult.status).toBe(1);
		expect(emptyResult.stdout).toBe("");
	});
});
