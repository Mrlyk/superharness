import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { PlannedTaskItem } from "./task-dag.js";

export interface TaskTraceEvent {
	ts: string;
	phase: string;
	event: string;
	detail: string;
	task?: number;
	round?: number;
	ref?: string;
	from?: string;
	to?: string;
	target?: string;
	provider?: string;
	verdict?: string;
	decision?: string;
	implementation_head?: string;
	issue_sources?: Array<{ service: string; path: string; sha256: string }>;
	reason?: string;
	durationMs?: number;
	shard_id?: string;
	fix_group?: string;
	repository?: string;
	profile?: string;
	taskId?: string;
	status?: string;
}

export interface TaskState {
	profile?: "full" | "lite";
	phase?: string;
	status?: string;
	updated_at?: string;
	completed_at?: string;
	sprint?: { current?: number; total?: number };
	tasks?: Array<PlannedTaskItem | Record<string, unknown>>;
	[key: string]: unknown;
}

export function readTaskState(taskPath: string): TaskState {
	if (!existsSync(taskPath)) {
		throw new Error(`Task not found: ${taskPath}`);
	}
	try {
		return JSON.parse(readFileSync(taskPath, "utf-8")) as TaskState;
	} catch {
		throw new Error(`Invalid task.json: ${taskPath}`);
	}
}

export function writeTaskState(taskPath: string, task: TaskState): void {
	const tempPath = `${taskPath}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(tempPath, `${JSON.stringify(task, null, 2)}\n`);
		renameSync(tempPath, taskPath);
	} catch (error) {
		rmSync(tempPath, { force: true });
		throw error;
	}
}

export function appendTaskTrace(
	tracePath: string,
	event: TaskTraceEvent,
): void {
	appendFileSync(tracePath, `${JSON.stringify(event)}\n`);
}

export function resolveGitCommonDirectory(repoDir: string): string {
	try {
		const path = String(
			execFileSync("git", ["rev-parse", "--git-common-dir"], {
				cwd: repoDir,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}),
		).trim();
		return realpathSync(resolve(repoDir, path));
	} catch {
		throw new Error(`Unable to resolve repository identity: ${repoDir}`);
	}
}

export function sameGitRepository(left: string, right: string): boolean {
	return resolveGitCommonDirectory(left) === resolveGitCommonDirectory(right);
}

export function reviewChangedPaths(
	projectDir: string,
	tasks: PlannedTaskItem[],
): Record<number, string[]> {
	return Object.fromEntries(
		tasks.map((task) => {
			if (typeof task.commit !== "string" || task.commit.length === 0) {
				throw new Error(`MISSING_REVIEW_COMMIT_FACTS: task ${task.id}`);
			}
			if (Array.isArray(task.changed_paths)) {
				return [task.id, [...task.changed_paths].sort()];
			}
			try {
				const output = String(
					execFileSync(
						"git",
						[
							"diff-tree",
							"--no-commit-id",
							"--name-only",
							"-r",
							"--root",
							task.commit,
						],
						{
							cwd: projectDir,
							encoding: "utf-8",
							stdio: ["ignore", "pipe", "ignore"],
						},
					),
				);
				return [task.id, output.split("\n").filter(Boolean).sort()];
			} catch {
				throw new Error(`UNABLE_TO_COMPUTE_REVIEW_DIFF: task ${task.id}`);
			}
		}),
	);
}

export function taskPathFor(projectDir: string, taskId: string): string {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
	return join(projectDir, ".superharness", "tasks", taskId, "task.json");
}
