import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectRequirementSnapshot } from "../../../src/telemetry/snapshot.js";

// 双跑对齐用例 spawn node 子进程 + 多次 git；全量测试并行时 5s 默认超时不够。
vi.setConfig({ testTimeout: 30_000 });

const MJS_SCRIPT_PATH = fileURLToPath(
	new URL(
		"../../../skills/delivery/to-coder/scripts/collect-metrics.mjs",
		import.meta.url,
	),
);

let repoDir: string;
let taskDir: string;
let workDir: string;

function git(args: string[], env?: Record<string, string>): void {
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

function runMjs(): Record<string, unknown> {
	const result = spawnSync(
		"node",
		[MJS_SCRIPT_PATH, taskDir, "--repo", repoDir],
		{ encoding: "utf-8" },
	);
	expect(result.status).toBe(0);
	return JSON.parse(result.stdout);
}

function writeTaskJson(content: unknown): void {
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify(content, null, "\t"),
	);
}

function writeTrace(lines: unknown[]): void {
	writeFileSync(
		join(taskDir, "trace.jsonl"),
		`${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
	);
}

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), "sh-telemetry-snapshot-"));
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

describe("collectRequirementSnapshot", () => {
	it("matches collect-metrics.mjs output on the same fixture", () => {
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
			{ "src/b.js": "b\n" },
			"item2",
			"2026-07-01T10:30:00Z",
		);

		writeTaskJson({
			name: "fixture",
			title: "Fixture Task",
			profile: "full",
			phase: "complete",
			implementation: { base_sha: baseSha },
			tasks: [
				{ id: 1, name: "item 1", status: "completed", commit: commit1 },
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
				detail: "start",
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
				detail: "progress",
			},
			{
				ts: "2026-07-01T09:06:00Z",
				phase: "implement",
				event: "implement:start",
				task: 1,
			},
			{
				ts: "2026-07-01T09:40:00Z",
				phase: "implement",
				event: "implement:status",
				detail: "DONE",
				task: 1,
			},
			// task 2 与 task 1 首尾相接：半开区间语义下是串行两波，防护 countWaves 边界。
			{
				ts: "2026-07-01T09:40:00Z",
				phase: "implement",
				event: "implement:start",
				task: 2,
			},
			{
				ts: "2026-07-01T10:30:00Z",
				phase: "implement",
				event: "implement:status",
				detail: "DONE",
				task: 2,
			},
			{
				ts: "2026-07-01T09:46:00Z",
				phase: "implement",
				event: "user:prompt",
				detail:
					"<task-notification><status>completed</status></task-notification>",
			},
			{
				ts: "2026-07-01T10:31:00Z",
				phase: "check",
				event: "task-reviewer:start",
				round: 1,
			},
			{
				ts: "2026-07-01T10:34:00Z",
				phase: "check",
				event: "task-reviewer:verdict",
				round: 1,
				status: "PASS",
			},
		]);

		const mjsResult = runMjs() as {
			totals: Record<string, unknown>;
			performance: Record<string, unknown>;
		};
		const record = collectRequirementSnapshot({ projectDir: repoDir, taskDir });

		expect(record).not.toBeNull();
		expect(record?.active_minutes).toBe(mjsResult.totals.active_minutes);
		// phase 桶单位须与 mjs 一致（分钟）：顶层字段与 metrics_json.totals 双双对齐。
		expect(record?.phase_minutes).toEqual(mjsResult.totals.phase_minutes);
		const metricsTotals = record?.metrics_json?.totals as Record<
			string,
			unknown
		>;
		expect(metricsTotals.phase_minutes).toEqual(mjsResult.totals.phase_minutes);
		expect(record?.insertions).toBe(mjsResult.totals.insertions);
		expect(record?.deletions).toBe(mjsResult.totals.deletions);
		expect(record?.files_changed).toBe(mjsResult.totals.files_changed);
		expect(record?.commits).toBe(mjsResult.totals.commits);
		expect(record?.rework).toBe(0);
		expect(
			(mjsResult.totals.rework as { user_requested: number }).user_requested,
		).toBe(0);
		expect(record?.metrics_json?.performance).toEqual(mjsResult.performance);
	});

	it("returns null when task.json is missing", () => {
		const record = collectRequirementSnapshot({ projectDir: repoDir, taskDir });
		expect(record).toBeNull();
	});

	it("includes the complete RevisionSet and structured concurrency events", () => {
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-12T08:00:00Z",
		);
		const head = commit({ "src/a.js": "a\n" }, "head", "2026-07-12T08:10:00Z");
		writeTaskJson({
			name: "fixture-revision-set",
			phase: "complete",
			implementation: { base_sha: baseSha },
			tasks: [{ id: 1, status: "completed", commit: head }],
		});
		writeFileSync(
			join(taskDir, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${head}\n\n## Verified Repository Heads\n\n\`\`\`yaml\nprimary_repo: primary\nrepositories:\n  primary:\n    path: .\n    head: ${head}\n  api:\n    path: ../api\n    head: ${"b".repeat(40)}\n\`\`\`\n`,
		);
		writeTrace([
			{
				ts: "2026-07-12T08:00:00Z",
				phase: "implement",
				event: "implement:start",
				detail: "sensitive requirement: migrate customer credentials",
				code: "const apiKey = 'secret-value'",
				task: 1,
				repository: "primary",
			},
			{
				ts: "2026-07-12T08:05:00Z",
				phase: "check",
				event: "task-reviewer:start",
				shard_id: "api",
				repository: "api",
			},
		]);

		const metrics = collectRequirementSnapshot({
			projectDir: repoDir,
			taskDir,
		})?.metrics_json;
		expect(metrics?.revision_set).toEqual({
			primary_repo: "primary",
			repositories: {
				api: { path: "../api", head: "b".repeat(40) },
				primary: { path: ".", head },
			},
		});
		expect(metrics?.concurrency_events).toEqual([
			{
				ts: "2026-07-12T08:00:00Z",
				phase: "implement",
				event: "implement:start",
				task: 1,
				repository: "primary",
			},
			{
				ts: "2026-07-12T08:05:00Z",
				phase: "check",
				event: "task-reviewer:start",
				shard_id: "api",
				repository: "api",
			},
		]);
		expect(JSON.stringify(metrics)).not.toContain("sensitive requirement");
		expect(JSON.stringify(metrics)).not.toContain("secret-value");
	});

	it("returns null when task phase is not complete", () => {
		writeTaskJson({ name: "fixture", phase: "implement" });
		const record = collectRequirementSnapshot({ projectDir: repoDir, taskDir });
		expect(record).toBeNull();
	});

	it("overlays a candidate completion without changing the task file", () => {
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-08-04T09:00:00Z",
		);
		writeTaskJson({
			name: "candidate-task",
			phase: "check",
			implementation: { base_sha: baseSha },
			created_at: "2026-08-04T10:00:00Z",
		});
		writeTrace([
			{ ts: "2026-08-04T10:00:00Z", phase: "check", event: "workflow:start" },
		]);

		const record = collectRequirementSnapshot({
			projectDir: repoDir,
			taskDir,
			taskOverride: {
				phase: "complete",
				completed_at: "2026-08-04T10:10:00.000Z",
			},
			additionalTraceEvents: [
				{
					ts: "2026-08-04T10:10:00.000Z",
					phase: "complete",
					event: "task:transition",
					from: "check",
					to: "complete",
				},
			],
		});

		expect(record?.finished_at).toBe("2026-08-04T10:10:00.000Z");
		expect(record?.active_minutes).toBe(10);
		expect(
			(
				JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")) as {
					phase: string;
				}
			).phase,
		).toBe("check");
	});

	it("excludes markdown documents from line counts and size input", () => {
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-01T09:00:00Z",
		);
		const commit1 = commit(
			{
				"src/a.js": "a1\na2\n",
				"docs/plan.md": "l1\nl2\nl3\nl4\n",
				"note.mdx": "x\n",
			},
			"item1",
			"2026-07-01T09:30:00Z",
		);
		writeTaskJson({
			name: "fixture",
			profile: "full",
			phase: "complete",
			implementation: { base_sha: baseSha },
			tasks: [{ id: 1, name: "item 1", status: "completed", commit: commit1 }],
			created_at: "2026-07-01T09:00:00Z",
		});
		writeTrace([
			{ ts: "2026-07-01T09:00:00Z", phase: "plan", event: "workflow:start" },
		]);

		const record = collectRequirementSnapshot({ projectDir: repoDir, taskDir });

		expect(record?.insertions).toBe(2);
		expect(record?.files_changed).toBe(1);
		expect(
			(record?.metrics_json?.size_rule_input as { insertions?: number })
				.insertions,
		).toBe(2);
	});

	it("derives first_pass, review and qa fields from trace", () => {
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-10T08:00:00Z",
		);
		const commit1 = commit(
			{ "src/a.js": "a\n" },
			"item1",
			"2026-07-10T09:00:00Z",
		);

		writeTaskJson({
			name: "fixture-quality",
			profile: "full",
			phase: "complete",
			implementation: { base_sha: baseSha },
			tasks: [{ id: 1, name: "item 1", status: "completed", commit: commit1 }],
			created_at: "2026-07-10T08:00:00Z",
		});

		writeTrace([
			{ ts: "2026-07-10T08:00:00Z", phase: "plan", event: "workflow:start" },
			{
				ts: "2026-07-10T08:05:00Z",
				phase: "implement",
				event: "task:transition",
				from: "plan",
				to: "implement",
			},
			{
				ts: "2026-07-10T08:10:00Z",
				phase: "qa",
				event: "qa:result",
				verdict: "pass",
			},
			{
				ts: "2026-07-10T08:15:00Z",
				phase: "check",
				event: "review:verdict",
				verdict: "REVISE",
			},
			{
				ts: "2026-07-10T08:20:00Z",
				phase: "check",
				event: "review:verdict",
				verdict: "APPROVED",
			},
			{ ts: "2026-07-10T08:25:00Z", phase: "qa", event: "e2e:gate-passed" },
			{
				ts: "2026-07-10T08:30:00Z",
				phase: "complete",
				event: "task:transition",
				from: "qa",
				to: "complete",
			},
		]);

		writeFileSync(
			join(taskDir, "qa-issues.json"),
			JSON.stringify([{ id: "1" }, { id: "2" }, { id: "3" }]),
		);

		const record = collectRequirementSnapshot({ projectDir: repoDir, taskDir });

		expect(record).not.toBeNull();
		expect(record?.first_pass).toBe(true);
		expect(record?.review_rounds).toBe(2);
		expect(record?.review_fail_count).toBe(1);
		expect(record?.qa_issues).toBe(3);
		expect(record?.e2e_outcome).toBe("passed");
		expect(record?.started_at).toBe("2026-07-10T08:00:00Z");
		expect(record?.finished_at).toBe("2026-07-10T08:30:00Z");
	});
});
