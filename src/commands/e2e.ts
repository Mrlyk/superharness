import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Command } from "commander";
import { getPackageRoot } from "../utils/fs.js";
import { playwrightToolsCommand } from "./e2e-playwright.js";

export const e2eCommand = new Command("e2e")
	.description("Playwright CLI 页面测试与报告")
	.addCommand(playwrightToolsCommand("doctor"))
	.addCommand(playwrightToolsCommand("cli"))
	.addCommand(
		new Command("report")
			.description("根据实际执行记录生成 HTML 报告")
			.argument("<results>", "results.json 文件路径")
			.action((results: string) => {
				const result = spawnSync(
					process.execPath,
					[
						join(
							getPackageRoot(),
							"skills/quality/e2e-execute/scripts/cli-report.mjs",
						),
						results,
					],
					{ stdio: "inherit" },
				);
				if (result.error) throw result.error;
				process.exitCode = result.status ?? 2;
			}),
	);
