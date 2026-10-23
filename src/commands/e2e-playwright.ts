import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import { e2eToolsWorkspace, runE2eTools } from "../toolkit/e2e-tools.js";
import { defaultContext } from "../toolkit/state.js";
import { getPackageRoot } from "../utils/fs.js";

export function playwrightToolsCommand(name: "doctor" | "cli") {
	const command = new Command(name).description(
		name === "doctor"
			? "检查固定工具版本与两个 Chromium 可执行文件"
			: "调用已安装的 Microsoft Playwright CLI（其余参数原样传递）",
	);
	if (name === "cli")
		command.argument("[args...]").allowUnknownOption(true).helpOption(false);
	return command.action(async (args: string[] = []) => {
		try {
			await runE2eTools({
				packageRoot: getPackageRoot(),
				workspace: e2eToolsWorkspace(
					getPackageRoot(),
					defaultContext("project"),
				),
				command: name === "doctor" ? "check" : "cli",
				args: name === "cli" ? args : [],
			});
		} catch {
			process.exitCode = 2;
		}
	});
}
