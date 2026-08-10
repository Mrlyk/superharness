import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	prepareCompletionBundle,
	resolveCompletionPlatform,
	sealCompletionBundle,
	spawnCompletionWorker,
} from "../telemetry/completion-sync.js";
import { nextCompletionTimestamp } from "../telemetry/completion-version.js";
import { loadTelemetryConfig } from "../telemetry/config.js";
import { parseTaskPlan } from "./task-dag.js";
import { withTaskLock } from "./task-lock.js";
import {
	type TaskState,
	appendTaskTrace,
	readTaskState,
	writeTaskState,
} from "./task-store.js";

export const TASK_PHASES = [
	"plan",
	"implement",
	"check",
	"complete",
	"qa",
] as const;

export type TaskPhase = (typeof TASK_PHASES)[number];
export type TransitionTarget = TaskPhase | "discarded";

export interface TransitionResult {
	changed: boolean;
	phase: string;
	status: string;
	warning?: string;
}

export interface TransitionDependencies {
	now?: () => string;
	loadConfig?: typeof loadTelemetryConfig;
	prepare?: typeof prepareCompletionBundle;
	seal?: typeof sealCompletionBundle;
	spawn?: typeof spawnCompletionWorker;
}

export interface TransitionInput extends TransitionDependencies {
	projectDir: string;
	taskId: string;
	target: string;
}

const STATUS_BY_PHASE: Record<TaskPhase, string> = {
	plan: "planning",
	implement: "in_progress",
	check: "review",
	complete: "completed",
	qa: "in_progress",
};

const ALLOWED_TRANSITIONS: Record<TaskPhase, readonly TaskPhase[]> = {
	plan: ["implement"],
	implement: ["check"],
	check: ["implement", "complete"],
	complete: ["qa"],
	qa: ["implement", "complete"],
};

function isTaskPhase(value: string): value is TaskPhase {
	return TASK_PHASES.includes(value as TaskPhase);
}

function validateTaskId(taskId: string): void {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
}

function isAlreadyCurrent(task: TaskState, target: TransitionTarget): boolean {
	if (target === "discarded") return task.status === "discarded";
	return (
		task.phase === target &&
		task.status === STATUS_BY_PHASE[target] &&
		(target === "complete" ? typeof task.completed_at === "string" : true)
	);
}

function canEnterCheck(task: TaskState): boolean {
	const plan = parseTaskPlan(task);
	if (plan.mode === "lite-serial") return true;
	return plan.tasks.every(
		(item) => item.status === "completed" && typeof item.commit === "string",
	);
}

function latestCompleteTraceTimestamp(tracePath: string): string | undefined {
	if (!existsSync(tracePath)) return undefined;
	let latest: { value?: string; timestamp: number } = {
		timestamp: Number.NEGATIVE_INFINITY,
	};
	for (const line of readFileSync(tracePath, "utf-8").split("\n")) {
		try {
			const event = JSON.parse(line) as { ts?: string; to?: string };
			const timestamp =
				event.to === "complete" ? Date.parse(event.ts ?? "") : Number.NaN;
			if (!Number.isNaN(timestamp) && timestamp > latest.timestamp)
				latest = { value: event.ts, timestamp };
		} catch {}
	}
	return latest.value;
}

function latestCompletionTimestamp(
	task: TaskState,
	tracePath: string,
): string | undefined {
	const candidates = [
		task.completed_at,
		latestCompleteTraceTimestamp(tracePath),
	].filter((value): value is string => !Number.isNaN(Date.parse(value ?? "")));
	return candidates.sort(
		(left, right) => Date.parse(right) - Date.parse(left),
	)[0];
}

function completionWarning(error: unknown): string {
	return `completion telemetry deferred: ${error instanceof Error ? error.message : String(error)}`;
}

export function transitionTask(
	projectDir: string,
	taskId: string,
	target: string,
): TransitionResult {
	return transitionTaskWithDependencies({ projectDir, taskId, target });
}

/** 测试专用依赖入口，使 completion 写序可在公共 transition seam 观察。 */
export function transitionTaskWithDependencies(
	input: TransitionInput,
): TransitionResult {
	const { projectDir, taskId, target } = input;
	validateTaskId(taskId);
	if (target !== "discarded" && !isTaskPhase(target))
		throw new Error(`Invalid target phase: ${target}`);

	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	const taskPath = join(taskDir, "task.json");
	const locked = withTaskLock(taskPath, () => {
		const task = readTaskState(taskPath);
		const currentPhase = task.phase;
		if (typeof currentPhase !== "string" || !isTaskPhase(currentPhase)) {
			throw new Error(`Invalid current phase: ${String(currentPhase)}`);
		}
		if (task.status === "discarded" && target !== "discarded") {
			throw new Error(`Task ${taskId} is discarded`);
		}
		const retryComplete =
			target === "complete" && isAlreadyCurrent(task, target);
		if (isAlreadyCurrent(task, target) && !retryComplete) {
			return {
				result: {
					changed: false,
					phase: currentPhase,
					status: task.status as string,
				},
			};
		}

		if (target !== "discarded" && target !== currentPhase) {
			const allowed = ALLOWED_TRANSITIONS[currentPhase];
			if (!allowed.includes(target)) {
				throw new Error(
					`Illegal phase transition: ${currentPhase} -> ${target}`,
				);
			}
		}
		if (
			currentPhase === "implement" &&
			target === "check" &&
			!canEnterCheck(task)
		) {
			throw new Error(
				"Cannot enter check before every task item is completed with a recorded commit",
			);
		}

		const now = (input.now ?? (() => new Date().toISOString()))();
		const tracePath = join(taskDir, "trace.jsonl");
		let warning: string | undefined;
		let preparedPath: string | undefined;
		let dispatch: { commonDir: string } | undefined;
		let completionVersion: string | undefined;
		let traceEvent: Parameters<typeof appendTaskTrace>[1] | undefined;
		const config =
			target === "complete"
				? (input.loadConfig ?? loadTelemetryConfig)(projectDir)
				: null;
		if (target === "complete") {
			completionVersion = retryComplete
				? task.completed_at
				: nextCompletionTimestamp({
						now,
						previous: latestCompletionTimestamp(task, tracePath),
					});
			traceEvent = {
				ts: completionVersion as string,
				phase: "complete",
				event: "task:transition",
				detail: `${currentPhase} -> ${target}`,
				from: currentPhase,
				to: target,
			};
			if (config) {
				try {
					const prepared = (input.prepare ?? prepareCompletionBundle)({
						projectDir,
						taskDir,
						taskId,
						projectName: config.projectName,
						endpoint: config.endpoint,
						platform: resolveCompletionPlatform({
							platforms: config.platforms,
						}),
						completionVersion: completionVersion as string,
						taskOverride: {
							phase: "complete",
							completed_at: completionVersion,
						},
						additionalTraceLines: retryComplete
							? undefined
							: [JSON.stringify(traceEvent)],
					});
					preparedPath = prepared.preparedPath;
					dispatch = prepared.dispatch;
				} catch (error) {
					warning = completionWarning(error);
				}
			}
		}

		if (retryComplete) {
			if (preparedPath) {
				try {
					(input.seal ?? sealCompletionBundle)({ preparedPath });
				} catch (error) {
					warning = completionWarning(error);
					dispatch = undefined;
				}
			}
			return {
				result: {
					changed: false,
					phase: currentPhase,
					status: task.status as string,
					warning,
				},
				dispatch,
			};
		}
		if (target === "discarded") {
			task.status = "discarded";
			task.completed_at = undefined;
		} else {
			task.phase = target;
			task.status = STATUS_BY_PHASE[target];
			if (target === "complete") task.completed_at = completionVersion;
		}
		task.updated_at = now;
		writeTaskState(taskPath, task);
		try {
			appendTaskTrace(
				tracePath,
				traceEvent ?? {
					ts: now,
					phase: task.phase as string,
					event: "task:transition",
					detail: `${currentPhase} -> ${target}`,
					from: currentPhase,
					to: target,
				},
			);
		} catch (error) {
			// task.json 是状态事实源；trace 写入失败不回滚已完成的原子状态更新。
			if (target === "complete") warning = completionWarning(error);
		}
		if (preparedPath) {
			try {
				(input.seal ?? sealCompletionBundle)({ preparedPath });
			} catch (error) {
				warning = completionWarning(error);
				dispatch = undefined;
			}
		}

		return {
			result: {
				changed: true,
				phase: task.phase as string,
				status: task.status as string,
				warning,
			},
			dispatch,
		};
	});
	if (locked.dispatch) {
		try {
			(input.spawn ?? spawnCompletionWorker)({ projectDir });
		} catch (error) {
			locked.result.warning = completionWarning(error);
		}
	}
	return locked.result;
}

/**
 * reopen 修复场景：把 worktree_path 锚定为当前主仓路径，
 * 使 hook 的 active-task 定位走规则 a（路径精确匹配），
 * 不受其他并行非终态任务影响。
 */
export function anchorTaskWorktree(projectDir: string, taskId: string): void {
	validateTaskId(taskId);
	const taskPath = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"task.json",
	);
	const task = readTaskState(taskPath);
	task.worktree_path = projectDir;
	writeTaskState(taskPath, task);
}
