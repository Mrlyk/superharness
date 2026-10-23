import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface TaskTraceEvent {
	ts: string;
	phase?: string;
	event: string;
	detail?: string;
	session_id?: string;
	task_id?: string | null;
	capability?: string;
	reason_code?: string;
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
	schema_version?: number;
	task_id?: string;
	title?: string;
	profile?: "full" | "lite";
	phase?: string;
	status?: string;
	updated_at?: string;
	completed_at?: string;
	sprint?: { current?: number; total?: number };
	tasks?: Array<Record<string, unknown>>;
	repositories?: Record<string, Record<string, unknown>>;
	artifacts?: Record<string, unknown>;
	worktree_path?: string | null;
	[key: string]: unknown;
}

export interface TaskRecord {
	path: string;
	schemaVersion: 2 | 3;
	mode: "task-backed" | "legacy-readonly";
	state: TaskState;
}

export interface MaterializeTaskInput {
	projectDir: string;
	taskId: string;
	title: string;
}

export interface MaterializeTaskResult {
	taskPath: string;
	created: boolean;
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

function writeJsonAtomic(path: string, value: unknown): void {
	mkdirSync(dirname(path), { recursive: true });
	const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`);
		renameSync(tempPath, path);
	} catch (error) {
		rmSync(tempPath, { force: true });
		throw error;
	}
}

export function writeTaskState(taskPath: string, task: TaskState): void {
	writeJsonAtomic(taskPath, task);
}

export function readTaskRecord(projectDir: string, taskId: string): TaskRecord {
	const path = taskPathFor(projectDir, taskId);
	const state = readTaskState(path);
	const schemaVersion = state.schema_version === 3 ? 3 : 2;
	return {
		path,
		schemaVersion,
		mode: schemaVersion === 3 ? "task-backed" : "legacy-readonly",
		state,
	};
}

export function materializeTask(
	input: MaterializeTaskInput,
): MaterializeTaskResult {
	const taskPath = taskPathFor(input.projectDir, input.taskId);
	if (existsSync(taskPath)) {
		const record = readTaskRecord(input.projectDir, input.taskId);
		if (record.mode === "legacy-readonly") {
			throw new Error(`LEGACY_TASK_READ_ONLY: ${input.taskId}`);
		}
		return { taskPath, created: false };
	}

	const now = new Date().toISOString();
	const state: TaskState = {
		schema_version: 3,
		task_id: input.taskId,
		title: input.title,
		created_at: now,
		updated_at: now,
		artifacts: {
			plan: null,
			reviews: [],
		},
		repositories: {
			primary: {
				path: ".",
				primary: true,
			},
		},
	};
	writeTaskState(taskPath, state);
	return { taskPath, created: true };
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

export function taskPathFor(projectDir: string, taskId: string): string {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
	return join(projectDir, ".superharness", "tasks", taskId, "task.json");
}
