import { Command } from "commander";
import {
	type UpdateProjectOptions,
	applyProjectUpdate,
} from "../internal/update-project.js";
import { createNpmUpdateCommand } from "./script-update.js";

function addProjectUpdateOptions(command: Command): Command {
	return command
		.option("-f, --force", "强制覆盖 spec 与配置文件 (需二次确认)", false)
		.option("-y, --yes", "所有交互默认 yes (CI 场景)", false)
		.option(
			"-p, --platforms <platforms>",
			"追加并刷新指定平台，逗号分隔 (合并进 config.yaml)",
		)
		.option("--dry-run", "预览 2.x → 3.0 迁移，不修改任何文件", false)
		.option(
			"--force-runtime-migration",
			"存在未结束 2.x task 时强制迁移为 legacy-readonly",
			false,
		);
}

export const updateCommand = createNpmUpdateCommand();

export const updateProjectCommand = addProjectUpdateOptions(
	new Command("__update-project"),
).action(async (options: UpdateProjectOptions) => {
	try {
		await applyProjectUpdate(options);
	} catch (error) {
		console.error(`项目更新失败: ${(error as Error).message}`);
		const exitCode = (error as { exitCode?: unknown }).exitCode;
		process.exit(typeof exitCode === "number" ? exitCode : 1);
	}
});
