import { execFileSync, spawn } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { updateTaskItem } from "../../../src/utils/task-item.js";
import { transitionTask } from "../../../src/utils/task-transition.js";

const tempDirs: string[] = [];

function makeGitRepo(): string {
	const repoDir = mkdtempSync(join(tmpdir(), "sh-task-repo-"));
	tempDirs.push(repoDir);
	execFileSync("git", ["init", "-q"], { cwd: repoDir });
	execFileSync("git", ["config", "user.email", "test@example.com"], {
		cwd: repoDir,
	});
	execFileSync("git", ["config", "user.name", "test"], { cwd: repoDir });
	// 内容含随机标记，确保不同仓库的 commit SHA 不会因空提交内容相同而重合
	writeFileSync(join(repoDir, "marker.txt"), `${Math.random()}\n`);
	execFileSync("git", ["add", "marker.txt"], { cwd: repoDir });
	execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir });
	return repoDir;
}

function commitSha(repoDir: string): string {
	return String(
		execFileSync("git", ["rev-parse", "HEAD"], {
			cwd: repoDir,
			encoding: "utf-8",
		}),
	).trim();
}

function commitPath(repoDir: string, path: string): string {
	mkdirSync(dirname(join(repoDir, path)), { recursive: true });
	writeFileSync(join(repoDir, path), `${path}\n`);
	execFileSync("git", ["add", path], { cwd: repoDir });
	execFileSync("git", ["commit", "-q", "-m", path], { cwd: repoDir });
	return commitSha(repoDir);
}

function readTask(taskPath: string): Record<string, unknown> {
	return JSON.parse(readFileSync(taskPath, "utf-8"));
}

function dagItem(id: number): Record<string, unknown> {
	return {
		id,
		name: `task ${id}`,
		status: "in_progress",
		depends_on: [],
		focused_verification: ["npx vitest run focused"],
	};
}

function writeTask(
	projectDir: string,
	taskId: string,
	state: Record<string, unknown>,
): string {
	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	mkdirSync(taskDir, { recursive: true });
	const taskPath = join(taskDir, "task.json");
	writeFileSync(taskPath, `${JSON.stringify(state, null, 2)}\n`);
	return taskPath;
}

function holdTaskLock(lockPath: string): Promise<ReturnType<typeof spawn>> {
	const child = spawn(
		process.execPath,
		[
			"-e",
			`require("node:fs").writeFileSync(${JSON.stringify(lockPath)}, JSON.stringify({ pid: process.pid, acquired_at: new Date().toISOString() })); process.stdout.write("locked\\n"); setInterval(() => {}, 1000);`,
		],
		{ stdio: ["ignore", "pipe", "inherit"] },
	);
	return new Promise((resolve, reject) => {
		child.once("error", reject);
		child.stdout.once("data", () => resolve(child));
	});
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("task item state machine", () => {
	it("starts a pending Full DAG item and records the implement:start trace", () => {
		const projectDir = makeGitRepo();
		const taskId = "08-07-full-start";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [{ ...dagItem(1), status: "pending" }],
		});

		expect(
			updateTaskItem(projectDir, taskId, { task: 1, action: "start" }),
		).toMatchObject({ changed: true, status: "in_progress" });
		expect(readTask(taskPath)).toMatchObject({
			tasks: [{ id: 1, status: "in_progress" }],
		});
		const events = readFileSync(join(dirname(taskPath), "trace.jsonl"), "utf-8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as Record<string, unknown>);
		expect(events).toEqual([
			expect.objectContaining({ event: "implement:start", task: 1 }),
		]);
	});

	it("rejects a concurrent item update while another process owns the task lock", async () => {
		const projectDir = makeGitRepo();
		const taskId = "08-04-concurrent-item";
		const initial = {
			phase: "implement",
			status: "in_progress",
			tasks: [{ id: 1, status: "pending" }],
		};
		const taskPath = writeTask(projectDir, taskId, initial);
		const owner = await holdTaskLock(`${taskPath}.lock`);

		try {
			expect(() =>
				updateTaskItem(projectDir, taskId, { task: 1, action: "start" }),
			).toThrow("TASK_STATE_BUSY");
			expect(readTask(taskPath)).toEqual(initial);
		} finally {
			owner.kill();
		}
	});

	it("completes a Full item, recording commit and sorted changed paths", () => {
		const projectDir = makeGitRepo();
		const taskId = "08-07-full-complete";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [dagItem(1)],
		});
		mkdirSync(join(projectDir, "src"), { recursive: true });
		writeFileSync(join(projectDir, "src/b.ts"), "b\n");
		writeFileSync(join(projectDir, "src/a.ts"), "a\n");
		execFileSync("git", ["add", "src/a.ts", "src/b.ts"], { cwd: projectDir });
		execFileSync("git", ["commit", "-q", "-m", "two files"], {
			cwd: projectDir,
		});
		const sha = commitSha(projectDir);

		expect(
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: sha,
			}),
		).toMatchObject({ changed: true, status: "completed", commit: sha });
		expect(readTask(taskPath)).toMatchObject({
			tasks: [
				{
					id: 1,
					status: "completed",
					result: "DONE",
					commit: sha,
					changed_paths: ["src/a.ts", "src/b.ts"],
				},
			],
		});
	});

	it("keeps Lite complete behavior and records changed paths", () => {
		const projectDir = makeGitRepo();
		const taskId = "07-30-lite";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 0, total: 1 },
			tasks: [{ id: 1, status: "in_progress" }],
		});
		const sha = commitPath(projectDir, "src/lite.ts");

		expect(
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: sha,
			}),
		).toMatchObject({ changed: true, commit: sha });
		expect(readTask(taskPath)).toMatchObject({
			tasks: [
				{
					id: 1,
					status: "completed",
					result: "DONE",
					commit: sha,
					changed_paths: ["src/lite.ts"],
				},
			],
		});
	});

	it("rejects a merge commit as a task completion commit", () => {
		const projectDir = makeGitRepo();
		const base = commitSha(projectDir);
		commitPath(projectDir, "src/main.ts");
		execFileSync("git", ["checkout", "-q", "-b", "side", base], {
			cwd: projectDir,
		});
		commitPath(projectDir, "src/side.ts");
		execFileSync("git", ["checkout", "-q", "-"], { cwd: projectDir });
		execFileSync("git", ["merge", "-q", "--no-ff", "-m", "merge", "side"], {
			cwd: projectDir,
		});
		const mergeSha = commitSha(projectDir);
		const taskId = "08-07-merge-commit";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [dagItem(1)],
		});

		expect(() =>
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: mergeSha,
			}),
		).toThrow("MERGE_COMMIT_NOT_ALLOWED");
		expect(readTask(taskPath)).toMatchObject({
			tasks: [{ id: 1, status: "in_progress" }],
		});
	});

	it("rejects a commit already recorded by another item", () => {
		const projectDir = makeGitRepo();
		const sha = commitPath(projectDir, "src/shared.ts");
		const taskId = "08-07-duplicate-commit";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [
				{ ...dagItem(1), status: "completed", result: "DONE", commit: sha },
				dagItem(2),
			],
		});

		expect(() =>
			updateTaskItem(projectDir, taskId, {
				task: 2,
				action: "complete",
				commit: sha,
			}),
		).toThrow("COMMIT_ALREADY_RECORDED");
		expect(readTask(taskPath)).toMatchObject({
			tasks: [{ id: 1 }, { id: 2, status: "in_progress" }],
		});
	});

	it("rejects a commit that is not an ancestor of the current HEAD", () => {
		const projectDir = makeGitRepo();
		const base = commitSha(projectDir);
		execFileSync("git", ["checkout", "-q", "-b", "stray", base], {
			cwd: projectDir,
		});
		const straySha = commitPath(projectDir, "src/stray.ts");
		execFileSync("git", ["checkout", "-q", "-"], { cwd: projectDir });
		const taskId = "08-07-off-head";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [dagItem(1)],
		});

		expect(() =>
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: straySha,
			}),
		).toThrow("COMMIT_NOT_ON_HEAD");
		expect(readTask(taskPath)).toMatchObject({
			tasks: [{ id: 1, status: "in_progress" }],
		});
	});

	it("records replan with its detail and rejects completing a pending item", () => {
		const projectDir = makeGitRepo();
		const sha = commitPath(projectDir, "src/replan.ts");
		const taskId = "08-07-replan";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [dagItem(1), { ...dagItem(2), status: "pending" }],
		});

		expect(
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "replan",
				detail: "conflicting design",
			}),
		).toMatchObject({ changed: true, status: "needs_replan" });
		expect(readTask(taskPath)).toMatchObject({
			tasks: [
				{ id: 1, status: "needs_replan", replan_detail: "conflicting design" },
				{ id: 2, status: "pending" },
			],
		});

		expect(() =>
			updateTaskItem(projectDir, taskId, {
				task: 2,
				action: "complete",
				commit: sha,
			}),
		).toThrow("Invalid task item status: pending");
	});

	it("keeps retries of one in-flight item idempotent while another item is active", () => {
		const projectDir = makeGitRepo();
		const taskId = "08-07-parallel-retry";
		writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [
				{ ...dagItem(1), status: "pending" },
				{ ...dagItem(2), status: "pending" },
			],
		});

		updateTaskItem(projectDir, taskId, { task: 1, action: "start" });
		updateTaskItem(projectDir, taskId, { task: 2, action: "start" });
		// sprint.current 现在指向 item 2；item 1 的重试仍然幂等而不是抛状态错误。
		expect(
			updateTaskItem(projectDir, taskId, { task: 1, action: "start" }),
		).toMatchObject({ changed: false, status: "in_progress" });

		const sha = commitPath(projectDir, "src/parallel.ts");
		expect(
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: sha,
			}),
		).toMatchObject({ changed: true, status: "completed", commit: sha });
		expect(
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: sha,
			}),
		).toMatchObject({ changed: false, status: "completed", commit: sha });
	});

	it("rejects a completion retry after the recorded commit was rewritten off HEAD", () => {
		const projectDir = makeGitRepo();
		const taskId = "08-07-amend-retry";
		writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [dagItem(1)],
		});
		const sha = commitPath(projectDir, "src/amended.ts");
		updateTaskItem(projectDir, taskId, {
			task: 1,
			action: "complete",
			commit: sha,
		});
		execFileSync("git", ["commit", "-q", "--amend", "-m", "rewritten"], {
			cwd: projectDir,
		});

		expect(() =>
			updateTaskItem(projectDir, taskId, {
				task: 1,
				action: "complete",
				commit: sha,
			}),
		).toThrow("COMMIT_NOT_ON_HEAD");
	});

	it("gates transition check on completed items with recorded commits", () => {
		const projectDir = makeGitRepo();
		const sha = commitPath(projectDir, "src/done.ts");
		const taskId = "08-07-check-gate";
		const taskPath = writeTask(projectDir, taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
			tasks: [
				{ ...dagItem(1), status: "completed", result: "DONE", commit: sha },
				dagItem(2),
			],
		});

		expect(() => transitionTask(projectDir, taskId, "check")).toThrow(
			/completed with a recorded commit/,
		);

		const state = readTask(taskPath);
		(state.tasks as Array<Record<string, unknown>>)[1] = {
			...dagItem(2),
			status: "completed",
			result: "DONE",
			commit: sha,
		};
		writeFileSync(taskPath, `${JSON.stringify(state, null, 2)}\n`);
		expect(transitionTask(projectDir, taskId, "check")).toMatchObject({
			phase: "check",
		});
	});
});
