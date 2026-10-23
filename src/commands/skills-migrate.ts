import { resolve } from "node:path";
import { Command } from "commander";
import { migrateToGlobal } from "../toolkit/migrate.js";
import { defaultContext } from "../toolkit/state.js";
import { getPackageRoot } from "../utils/fs.js";
import { confirm } from "../utils/prompt.js";

export function createSkillsMigrateCommand(): Command {
	return new Command("migrate")
		.description("将指定项目的托管安装迁移到全局，保留项目知识与自定义文件")
		.requiredOption("--project [path]", "当前或指定项目")
		.option("--dry-run", "只预览，不安装或删除")
		.option("-y, --yes", "确认执行预览所列迁移")
		.option("--json", "输出 JSON")
		.action(
			async (options: {
				project: string | boolean;
				dryRun?: boolean;
				yes?: boolean;
				json?: boolean;
			}) => {
				try {
					const context = defaultContext("project");
					if (typeof options.project === "string")
						context.projectDir = resolve(options.project);
					const packageRoot = getPackageRoot();
					const preview = await migrateToGlobal(context, {
						packageRoot,
						dryRun: true,
					});
					if (!options.dryRun && !options.yes) {
						console.log(JSON.stringify(preview, null, 2));
						if (
							!(await confirm("确认迁移这些托管文件？", { defaultYes: false }))
						)
							return;
					}
					const result = options.dryRun
						? preview
						: await migrateToGlobal(context, {
								packageRoot,
								dryRun: false,
								expectedPlan: preview.fingerprint,
							});
					console.log(
						options.json
							? JSON.stringify(result)
							: `${options.dryRun ? "迁移预览" : "迁移完成"}：${result.skills.length} 项技能。项目知识和自定义文件已保留。`,
					);
				} catch (error) {
					console.error(error instanceof Error ? error.message : String(error));
					process.exitCode = 1;
				}
			},
		);
}
