import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseTaskPlan } from "./task-dag.js";
import { withTaskLock } from "./task-lock.js";
import {
	appendTaskTrace,
	readTaskState,
	writeTaskState,
} from "./task-store.js";

export type TaskItemAction =
	| "start"
	| "complete"
	| "replan"
	| "context"
	| "block";

export interface TaskItemInput {
	task: number;
	action: TaskItemAction;
	commit?: string;
	detail?: string;
}

export interface TaskItemResult {
	changed: boolean;
	task: number;
	status: string;
	result?: "DONE" | "NEEDS_CONTEXT" | "BLOCKED";
	commit?: string;
}

function validateTaskId(taskId: string): void {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
}

function resolveCommit(repoDir: string, commit: string): string {
	try {
		return String(
			execFileSync("git", ["rev-parse", "--verify", `${commit}^{commit}`], {
				cwd: repoDir,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}),
		).trim();
	} catch {
		throw new Error(`Unable to resolve commit: ${commit}`);
	}
}

function commitParents(repoDir: string, commit: string): string[] {
	try {
		return String(
			execFileSync("git", ["rev-list", "--parents", "-n", "1", commit], {
				cwd: repoDir,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}),
		)
			.trim()
			.split(/\s+/)
			.slice(1);
	} catch {
		throw new Error(`Unable to inspect commit parents: ${commit}`);
	}
}

function commitChangedPaths(repoDir: string, commit: string): string[] {
	try {
		return String(
			execFileSync(
				"git",
				["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", commit],
				{
					cwd: repoDir,
					encoding: "utf-8",
					stdio: ["ignore", "pipe", "ignore"],
				},
			),
		)
			.split("\n")
			.filter(Boolean)
			.sort();
	} catch {
		throw new Error(`Unable to inspect commit diff: ${commit}`);
	}
}

function isCommitAncestor(
	repoDir: string,
	ancestor: string,
	descendant: string,
): boolean {
	try {
		execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
			cwd: repoDir,
			stdio: "ignore",
		});
		return true;
	} catch {
		return false;
	}
}

function verifyCompletionCommit(context: {
	projectDir: string;
	task: ReturnType<typeof readTaskState>;
	itemId: number;
	commit: string;
}): void {
	const { projectDir, task, itemId, commit } = context;
	if (commitParents(projectDir, commit).length !== 1) {
		throw new Error(`MERGE_COMMIT_NOT_ALLOWED: ${commit}`);
	}
	const duplicated = (task.tasks ?? []).some(
		(candidate) => candidate.id !== itemId && candidate.commit === commit,
	);
	if (duplicated) {
		throw new Error(`COMMIT_ALREADY_RECORDED: ${commit}`);
	}
	if (!isCommitAncestor(projectDir, commit, "HEAD")) {
		throw new Error(`COMMIT_NOT_ON_HEAD: ${commit}`);
	}
}

function updateTaskItemLocked(
	projectDir: string,
	taskId: string,
	input: TaskItemInput,
): TaskItemResult {
	validateTaskId(taskId);
	if (
		input.action !== "start" &&
		input.action !== "complete" &&
		input.action !== "replan" &&
		input.action !== "context" &&
		input.action !== "block"
	) {
		throw new Error(`Invalid task item action: ${input.action}`);
	}
	if (!Number.isSafeInteger(input.task) || input.task < 1) {
		throw new Error(`Invalid task item: ${input.task}`);
	}

	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	const taskPath = join(taskDir, "task.json");
	const task = readTaskState(taskPath);
	const previousTask = structuredClone(task);
	if (task.phase !== "implement") {
		throw new Error(`Task ${taskId} is not in implement phase`);
	}
	const item = task.tasks?.find((candidate) => candidate.id === input.task);
	if (!item) {
		throw new Error(`Invalid task item: ${input.task}`);
	}
	if (input.action === "complete" && !input.commit) {
		throw new Error("complete requires --commit");
	}
	const commit =
		input.action === "complete"
			? resolveCommit(projectDir, input.commit as string)
			: undefined;
	parseTaskPlan(task);
	// 幂等判断只看 item 自身状态：并行波中 sprint.current 只保留最后活动项，
	// 不能作为其他 in-flight item 重试的门槛。
	if (input.action === "complete") {
		verifyCompletionCommit({
			projectDir,
			task,
			itemId: input.task,
			commit: commit as string,
		});
	}
	if (
		input.action === "start" &&
		item.status === "in_progress" &&
		item.result === undefined
	) {
		return { changed: false, task: input.task, status: "in_progress" };
	}
	if (
		input.action === "context" &&
		item.status === "in_progress" &&
		item.result === "NEEDS_CONTEXT"
	) {
		return {
			changed: false,
			task: input.task,
			status: "in_progress",
			result: "NEEDS_CONTEXT",
		};
	}
	if (
		input.action === "block" &&
		item.status === "blocked" &&
		item.result === "BLOCKED"
	) {
		return {
			changed: false,
			task: input.task,
			status: "blocked",
			result: "BLOCKED",
		};
	}
	if (
		input.action === "complete" &&
		item.status === "completed" &&
		item.result === "DONE" &&
		item.commit === commit
	) {
		return {
			changed: false,
			task: input.task,
			status: "completed",
			result: "DONE",
			commit,
		};
	}
	const canRestartNeedsContext =
		input.action === "start" &&
		item.status === "in_progress" &&
		item.result === "NEEDS_CONTEXT";
	const allowedStatuses =
		input.action === "start"
			? ["pending", "needs_context", "blocked"]
			: ["in_progress"];
	if (
		!canRestartNeedsContext &&
		!allowedStatuses.includes(item.status as string)
	) {
		throw new Error(`Invalid task item status: ${String(item.status)}`);
	}
	const now = new Date().toISOString();
	if (input.action === "start") {
		item.status = "in_progress";
		item.result = undefined;
	} else if (input.action === "complete") {
		item.status = "completed";
		item.result = "DONE";
		item.commit = commit;
		item.changed_paths = commitChangedPaths(projectDir, commit as string);
	} else if (input.action === "replan") {
		item.status = "needs_replan";
		item.result = undefined;
		item.replan_detail = input.detail ?? "replan requested";
	} else if (input.action === "context") {
		item.result = "NEEDS_CONTEXT";
	} else {
		item.status = "blocked";
		item.result = "BLOCKED";
	}
	task.sprint = { ...task.sprint, current: input.task };
	task.updated_at = now;
	writeTaskState(taskPath, task);
	try {
		appendTaskTrace(join(taskDir, "trace.jsonl"), {
			ts: now,
			phase: "implement",
			event: input.action === "start" ? "implement:start" : "implement:status",
			detail:
				input.action === "start"
					? "start"
					: input.action === "complete"
						? "DONE"
						: input.action === "replan"
							? "NEEDS_REPLAN"
							: input.action === "context"
								? "NEEDS_CONTEXT"
								: "BLOCKED",
			task: input.task,
			ref: commit,
		});
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		try {
			writeTaskState(taskPath, previousTask);
		} catch (restoreError) {
			const restoreDetail =
				restoreError instanceof Error
					? restoreError.message
					: String(restoreError);
			throw new Error(
				`Failed to append task trace and restore task state: ${detail}; ${restoreDetail}`,
			);
		}
		throw new Error(`Failed to append task trace: ${detail}`);
	}

	if (input.action === "start") {
		return { changed: true, task: input.task, status: "in_progress" };
	}
	if (input.action === "complete") {
		return {
			changed: true,
			task: input.task,
			status: "completed",
			result: "DONE",
			commit,
		};
	}
	if (input.action === "replan") {
		return { changed: true, task: input.task, status: "needs_replan" };
	}
	if (input.action === "context") {
		return {
			changed: true,
			task: input.task,
			status: "in_progress",
			result: "NEEDS_CONTEXT",
		};
	}
	return {
		changed: true,
		task: input.task,
		status: "blocked",
		result: "BLOCKED",
	};
}

export function updateTaskItem(
	projectDir: string,
	taskId: string,
	input: TaskItemInput,
): TaskItemResult {
	validateTaskId(taskId);
	const taskPath = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"task.json",
	);
	return withTaskLock(taskPath, () =>
		updateTaskItemLocked(projectDir, taskId, input),
	);
}
