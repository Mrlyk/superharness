import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { Argument, Command } from "commander";
import { groupFindings, parseFindingInputs } from "../utils/finding-groups.js";
import { logError, logSuccess, logWarn } from "../utils/log.js";
import { parseTaskPlan } from "../utils/task-dag.js";
import {
	type TaskEvidenceResult,
	validateTaskEvidence,
} from "../utils/task-evidence.js";
import { type TaskItemAction, updateTaskItem } from "../utils/task-item.js";
import { readTaskState, reviewChangedPaths } from "../utils/task-store.js";
import {
	type E2eTraceOutcome,
	PERFORMANCE_OBSERVATIONS,
	type PerformanceObservation,
	type TaskTraceWriteResult,
	recordTaskE2eTrace,
	recordTaskPerformanceTrace,
	startTaskTrace,
} from "../utils/task-trace-events.js";
import {
	anchorTaskWorktree,
	transitionTask,
} from "../utils/task-transition.js";
import { createTaskWorktreeCommand } from "./task-worktree.js";

export {
	updateTaskItem,
	type TaskItemInput,
	type TaskItemResult,
} from "../utils/task-item.js";

export {
	TASK_PHASES,
	transitionTask,
	transitionTaskWithDependencies,
	type TaskPhase,
	type TransitionDependencies,
	type TransitionResult,
	type TransitionTarget,
} from "../utils/task-transition.js";

export {
	recordTaskE2eTrace,
	recordTaskPerformanceTrace,
	startTaskTrace,
	type E2eTraceInput,
	type E2eTraceOutcome,
	type PerformanceObservation,
	PERFORMANCE_OBSERVATIONS,
	type PerformanceTraceInput,
	type TaskTraceWriteResult,
} from "../utils/task-trace-events.js";

export interface TaskCommandDependencies {
	cwd?: () => string;
	validateEvidence?: (projectDir: string, taskId: string) => TaskEvidenceResult;
	writeOutput?: (value: string) => void;
	writeError?: (value: string) => void;
}

function taskPath(projectDir: string, taskId: string): string {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
	return join(projectDir, ".superharness", "tasks", taskId, "task.json");
}

function writeJson(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value)}\n`);
}

function createDagCommand(cwd: () => string): Command {
	return new Command("validate")
		.description("校验 Full task DAG")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			const plan = parseTaskPlan(readTaskState(taskPath(cwd(), taskId)));
			const result =
				plan.mode === "dag"
					? { ...plan.validation, mode: "dag" }
					: { valid: true, mode: "lite-serial", errors: [] };
			if (options.json) writeJson(result);
			else logSuccess(JSON.stringify(result));
			if (!result.valid) process.exitCode = 1;
		});
}

function readTaskLocalInput(
	projectDir: string,
	taskId: string,
	input: string,
): unknown {
	const resolved = resolve(projectDir, input);
	const taskDir = resolve(projectDir, ".superharness", "tasks", taskId);
	const inTask =
		relative(taskDir, resolved) &&
		!relative(taskDir, resolved).startsWith("..");
	const inTemp = resolved.startsWith(resolve(tmpdir()));
	if (!inTask && !inTemp)
		throw new Error("Input must be task-local or temporary");
	return JSON.parse(readFileSync(resolved, "utf-8")) as unknown;
}

function createFindingGroupsCommand(cwd: () => string): Command {
	return new Command("group-findings")
		.argument("<task-id>", "任务目录名")
		.requiredOption("--input <path>", "task-local JSON input")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { input: string }) => {
			const plan = parseTaskPlan(readTaskState(taskPath(cwd(), taskId)));
			if (plan.mode !== "dag") throw new Error("DAG metadata required");
			const findings = parseFindingInputs(
				readTaskLocalInput(cwd(), taskId, options.input),
			);
			// changed_paths 缺失时按 commit 现算，保证同路径 finding 不被拆进并行修复组。
			const changedPathsByTask = reviewChangedPaths(cwd(), plan.tasks);
			const tasks = plan.tasks.map((task) => ({
				...task,
				changed_paths: task.changed_paths ?? changedPathsByTask[task.id],
			}));
			writeJson(groupFindings({ tasks, findings }));
		});
}

function createTransitionCommand(cwd: () => string): Command {
	return new Command("transition")
		.description("按合法阶段转换更新 task.json 的 phase/status")
		.argument("<task-id>", "任务目录名")
		.argument("<phase>", "目标阶段: plan|implement|check|complete|qa|discarded")
		.option(
			"--anchor-cwd",
			"把 worktree_path 锚定为当前目录（reopen 修复场景，保证 hook 精确归属）",
		)
		.action(
			(taskId: string, phase: string, options: { anchorCwd?: boolean }) => {
				try {
					const result = transitionTask(cwd(), taskId, phase);
					if (options.anchorCwd) anchorTaskWorktree(cwd(), taskId);
					const suffix = result.changed ? "已更新" : "无需更新";
					logSuccess(
						`${taskId}: phase=${result.phase}, status=${result.status} (${suffix})`,
					);
					if (result.warning) logWarn(result.warning);
				} catch (error) {
					logError(error instanceof Error ? error.message : String(error));
					process.exitCode = 1;
				}
			},
		);
}

function handleTaskItem(cwd: () => string, ...args: unknown[]): void {
	const [taskId, taskNumber, action, options] = args as [
		string,
		string,
		TaskItemAction,
		{ commit?: string; detail?: string },
	];
	try {
		const result = updateTaskItem(cwd(), taskId, {
			task: Number(taskNumber),
			action,
			commit: options.commit,
			detail: options.detail,
		});
		const suffix = result.changed ? "已更新" : "无需更新";
		logSuccess(
			`${taskId}: task=${result.task}, status=${result.status} (${suffix})`,
		);
	} catch (error) {
		logError(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}

function createItemCommand(cwd: () => string): Command {
	return new Command("item")
		.description("原子更新实现 task item 状态")
		.argument("<task-id>", "任务目录名")
		.argument("<task-number>", "plan task 编号")
		.argument("<action>", "动作: start|complete|replan|context|block")
		.option("--commit <sha>", "complete 动作对应的 commit")
		.option("--detail <reason>", "replan 的原因")
		.action((...args: unknown[]) => handleTaskItem(cwd, ...args));
}

function logTraceResult(taskId: string, result: TaskTraceWriteResult): void {
	const suffix = result.changed ? "已更新" : "无需更新";
	logSuccess(`${taskId}: event=${result.event} (${suffix})`);
}

function handleTaskStart(
	cwd: () => string,
	taskId: string,
	options: { requirement: string },
): void {
	try {
		logTraceResult(taskId, startTaskTrace(cwd(), taskId, options.requirement));
	} catch (error) {
		logError(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}

function createStartCommand(cwd: () => string): Command {
	return new Command("start")
		.description("记录任务 workflow:start 起点事件")
		.argument("<task-id>", "任务目录名")
		.requiredOption("--requirement <summary>", "用户需求的一句话摘要")
		.action((taskId: string, options: { requirement: string }) =>
			handleTaskStart(cwd, taskId, options),
		);
}

function handleTaskE2e(cwd: () => string, ...args: unknown[]): void {
	const [taskId, outcome, options] = args as [
		string,
		string,
		{ detail: string },
	];
	try {
		logTraceResult(
			taskId,
			recordTaskE2eTrace(cwd(), taskId, {
				outcome: outcome as E2eTraceOutcome,
				detail: options.detail,
			}),
		);
	} catch (error) {
		logError(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}

function createE2eCommand(cwd: () => string): Command {
	return new Command("e2e")
		.description("记录受控 E2E gate trace 事件")
		.argument("<task-id>", "任务目录名")
		.argument("<outcome>", "E2E gate 结果: passed|skipped")
		.requiredOption("--detail <detail>", "首个 UI 验收点或跳过原因")
		.action((...args: unknown[]) => handleTaskE2e(cwd, ...args));
}

function handleTaskObservation(cwd: () => string, ...args: unknown[]): void {
	const [taskId, observation, options] = args as [
		string,
		PerformanceObservation,
		{
			detail?: string;
			shard?: string;
			fixGroup?: string;
			repository?: string;
		},
	];
	try {
		logTraceResult(
			taskId,
			recordTaskPerformanceTrace(cwd(), taskId, {
				observation,
				detail: options.detail,
				shardId: options.shard,
				fixGroup: options.fixGroup,
				repository: options.repository,
			}),
		);
	} catch (error) {
		logError(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}

function createObserveCommand(cwd: () => string): Command {
	return new Command("observe")
		.description("记录 reviewer 与最终验证的性能事件")
		.argument("<task-id>", "任务目录名")
		.addArgument(
			new Argument("<observation>", PERFORMANCE_OBSERVATIONS.join("|")).choices(
				[...PERFORMANCE_OBSERVATIONS],
			),
		)
		.option("--detail <detail>", "范围或失败原因")
		.option("--shard <id>", "关联 review shard")
		.option("--fix-group <id>", "关联 fix group")
		.option("--repository <id>", "关联 repository")
		.action((...args: unknown[]) => handleTaskObservation(cwd, ...args));
}

function printEvidence(
	result: TaskEvidenceResult,
	json: boolean,
	writeOutput: (value: string) => void,
): void {
	if (json) {
		writeOutput(`${JSON.stringify(result)}\n`);
		return;
	}
	writeOutput(
		result.valid
			? `Evidence valid: ${result.verifiedHead} -> ${result.currentHead}\n`
			: `Evidence invalid: ${result.reason}\n${result.violations.map((item) => `${item.commit} ${item.path}`).join("\n")}\n`,
	);
}

function createEvidenceCommand(dependencies: TaskCommandDependencies): Command {
	const cwd = dependencies.cwd ?? process.cwd;
	const validateEvidence =
		dependencies.validateEvidence ?? validateTaskEvidence;
	const writeOutput =
		dependencies.writeOutput ??
		((value: string) => process.stdout.write(value));
	const writeError =
		dependencies.writeError ?? ((value: string) => process.stderr.write(value));
	return new Command("evidence")
		.description("校验完成证据是否仅包含任务证据后代提交")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			try {
				const result = validateEvidence(cwd(), taskId);
				printEvidence(result, Boolean(options.json), writeOutput);
				if (!result.valid) process.exitCode = 1;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (options.json)
					writeOutput(`${JSON.stringify({ error: message })}\n`);
				else writeError(`${message}\n`);
				process.exitCode = 1;
			}
		});
}

export function createTaskCommand(
	dependencies: TaskCommandDependencies = {},
): Command {
	const cwd = dependencies.cwd ?? process.cwd;
	return new Command("task")
		.description("管理 superharness 任务状态")
		.addCommand(createDagCommand(cwd))
		.addCommand(createTaskWorktreeCommand(cwd))
		.addCommand(createFindingGroupsCommand(cwd))
		.addCommand(createTransitionCommand(cwd))
		.addCommand(createItemCommand(cwd))
		.addCommand(createStartCommand(cwd))
		.addCommand(createE2eCommand(cwd))
		.addCommand(createObserveCommand(cwd))
		.addCommand(createEvidenceCommand(dependencies));
}

export const taskCommand = createTaskCommand();
