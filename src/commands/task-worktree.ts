import { join } from "node:path";
import { Command } from "commander";
import { logSuccess } from "../utils/log.js";
import {
	primaryRepository,
	readTaskRepositories,
} from "../utils/task-repositories.js";
import { readTaskState } from "../utils/task-store.js";
import { pruneTaskWorktree } from "../utils/task-worktree-cleanup.js";
import { createTaskWorktree } from "../utils/task-worktree-create.js";
import {
	flatTaskWorktreePath,
	resolveTaskWorktreePath,
} from "../utils/worktree-layout.js";

function taskPath(projectDir: string, taskId: string): string {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
	return join(projectDir, ".superharness", "tasks", taskId, "task.json");
}

export function createTaskWorktreeCommand(cwd: () => string): Command {
	const worktree = new Command("worktree").description(
		"解析 task worktree 路径",
	);
	worktree
		.command("path")
		.description("返回 task worktree 路径")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			const projectDir = cwd();
			const state = readTaskState(taskPath(projectDir, taskId));
			const primary = primaryRepository(
				readTaskRepositories(state, projectDir),
			);
			const repositoryPath = state.repositories?.[primary.id]?.worktree_path;
			const persistedWorktreePath =
				state.schema_version === 3 && typeof repositoryPath === "string"
					? repositoryPath
					: typeof state.worktree_path === "string"
						? state.worktree_path
						: undefined;
			const path = resolveTaskWorktreePath({
				projectDir,
				taskId,
				persistedWorktreePath,
			});
			const flatPath = flatTaskWorktreePath({ projectDir, taskId });
			const result = {
				path,
				layout:
					persistedWorktreePath && path !== flatPath ? "legacy" : "flat-v1",
				persisted: Boolean(persistedWorktreePath),
			};
			if (options.json) process.stdout.write(`${JSON.stringify(result)}\n`);
			else logSuccess(JSON.stringify(result));
		});
	worktree
		.command("create")
		.description("创建或复用任务级单 worktree")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			const result = createTaskWorktree(cwd(), { taskId });
			if (options.json) process.stdout.write(`${JSON.stringify(result)}\n`);
			else logSuccess(JSON.stringify(result));
		});
	worktree
		.command("prune")
		.description("安全回收已完成任务的 worktree")
		.argument("<task-id>", "任务目录名")
		.option("--json", "输出机器可读 JSON")
		.action((taskId: string, options: { json?: boolean }) => {
			const result = pruneTaskWorktree(cwd(), { taskId });
			if (options.json) process.stdout.write(`${JSON.stringify(result)}\n`);
			else logSuccess(JSON.stringify(result));
		});
	return worktree;
}
