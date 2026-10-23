import { Command } from "commander";
import { logError, logSuccess } from "../utils/log.js";
import { resolveProjectDirectory } from "../utils/project-context.js";
import { commitTaskPlan } from "../utils/task-artifact-commit.js";
import {
	MultipleRepoCandidatesError,
	addTaskRepository,
} from "../utils/task-repos-manage.js";
import { readTaskRepositories } from "../utils/task-repositories.js";
import {
	materializeTask,
	readTaskState,
	taskPathFor,
} from "../utils/task-store.js";
import { createTaskWorktreeCommand } from "./task-worktree.js";

export interface TaskCommandDependencies {
	cwd?: () => string;
	materialize?: typeof materializeTask;
	commitPlan?: typeof commitTaskPlan;
	writeOutput?: (value: string) => void;
}

function writeJson(value: unknown, writeOutput: (value: string) => void): void {
	writeOutput(`${JSON.stringify(value)}\n`);
}

function createCommitCommand(
	cwd: () => string,
	writeOutput: (value: string) => void,
	commitPlan: typeof commitTaskPlan,
): Command {
	return new Command("commit")
		.description("提交 Task-backed 计划工件")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			try {
				const result = commitPlan({ projectDir: cwd(), taskId });
				if (options.json) writeJson(result, writeOutput);
				else
					logSuccess(
						`${taskId}: ${result.created ? `committed ${result.commit.slice(0, 7)}` : "unchanged"}`,
					);
			} catch (error) {
				logError(error instanceof Error ? error.message : String(error));
				process.exitCode = 1;
			}
		});
}

function createMaterializeCommand(
	cwd: () => string,
	writeOutput: (value: string) => void,
	materialize: typeof materializeTask,
): Command {
	return new Command("create")
		.description("物化 schema v3 Task-backed 证据")
		.argument("<task-id>", "任务目录名")
		.requiredOption("--title <title>", "任务标题")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { title: string; json?: boolean }) => {
			try {
				const title = options.title.trim();
				if (!title) throw new Error("Task title must not be blank");
				const result = materialize({
					projectDir: cwd(),
					taskId,
					title,
				});
				if (options.json) writeJson(result, writeOutput);
				else logSuccess(`${taskId}: ${result.created ? "created" : "reused"}`);
			} catch (error) {
				logError(error instanceof Error ? error.message : String(error));
				process.exitCode = 1;
			}
		});
}

function createReposCommand(
	cwd: () => string,
	writeOutput: (value: string) => void,
): Command {
	const repos = new Command("repos").description(
		"管理 Task-backed 任务的参与仓",
	);
	repos
		.command("add")
		.description("发现或克隆参与仓并登记到 schema v3 task")
		.argument("<task-id>", "任务目录名")
		.argument("<git-url>", "参与仓地址")
		.option("--path <dir>", "显式指定本机路径")
		.option("--json", "输出机器可读 JSON")
		.action(
			async (
				taskId: string,
				url: string,
				options: { path?: string; json?: boolean },
			) => {
				try {
					const result = await addTaskRepository({
						projectDir: cwd(),
						taskId,
						url,
						path: options.path,
					});
					if (options.json) writeJson(result, writeOutput);
					else
						logSuccess(
							`${taskId}: id=${result.id}, path=${result.path}, source=${result.source}`,
						);
				} catch (error) {
					if (error instanceof MultipleRepoCandidatesError) {
						logError(
							`发现多个候选仓库路径，请使用 --path 指定：\n${error.candidates.join("\n")}`,
						);
					} else {
						logError(error instanceof Error ? error.message : String(error));
					}
					process.exitCode = 1;
				}
			},
		);
	repos
		.command("list")
		.description("展示 task.json 中已登记的参与仓")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			const projectDir = cwd();
			const state = readTaskState(taskPathFor(projectDir, taskId));
			const repositories = readTaskRepositories(state, projectDir);
			if (options.json) writeJson(repositories, writeOutput);
			else
				for (const repository of repositories) {
					logSuccess(
						`${repository.id}: path=${repository.path}${repository.primary ? " (primary)" : ""}${repository.url ? ` url=${repository.url}` : ""}`,
					);
				}
		});
	return repos;
}

export function createTaskCommand(
	dependencies: TaskCommandDependencies = {},
): Command {
	const cwd = dependencies.cwd ?? (() => resolveProjectDirectory());
	const writeOutput =
		dependencies.writeOutput ??
		((value: string) => process.stdout.write(value));
	const materialize = dependencies.materialize ?? materializeTask;
	const commitPlan = dependencies.commitPlan ?? commitTaskPlan;
	return new Command("task")
		.description("管理 Task-backed 证据、仓库与 worktree")
		.addCommand(createMaterializeCommand(cwd, writeOutput, materialize))
		.addCommand(createCommitCommand(cwd, writeOutput, commitPlan))
		.addCommand(createTaskWorktreeCommand(cwd))
		.addCommand(createReposCommand(cwd, writeOutput));
}

export const taskCommand = createTaskCommand();
