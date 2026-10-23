import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { InstallContext } from "./state.js";
import { toolDependency } from "./tool-catalog.js";

export interface ToolBinding {
	id: string;
	status: "installed" | "reused" | "configured";
	packageRoot?: string;
	binDir?: string;
	authorization?: string;
}

/** 工程脚本负责全局 CLI 安装，技能和 MCP 配置仍由安装事务提交。 */
export function prepareTools(
	context: InstallContext,
	ids: string[],
	packageRoot: string,
) {
	const tools = [...new Set(ids)].map(toolDependency);
	const bindings: ToolBinding[] = tools
		.filter((tool) => tool.kind === "mcp")
		.map((tool) => ({
			id: tool.id,
			status: "configured",
			authorization: tool.authorization,
		}));
	const cliIds = tools
		.filter((tool) => tool.kind === "npm")
		.map((tool) => tool.id);
	if (!cliIds.length) return { bindings };
	const result = spawnSync(
		process.execPath,
		[
			join(packageRoot, "scripts/install-cli-dependencies.mjs"),
			...cliIds,
			"--json",
		],
		{
			encoding: "utf8",
			timeout: (cliIds.length + 2) * 240000,
			env: { ...process.env, SUPERHARNESS_HOME: context.stateDir },
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	if (result.status !== 0)
		throw new Error(
			"全局 CLI 准备失败，本次技能和 MCP 配置尚未提交。已安装的全局工具会保留。",
		);
	const installed = JSON.parse(result.stdout) as ToolBinding[];
	if (
		!Array.isArray(installed) ||
		installed.length !== cliIds.length ||
		new Set(installed.map((tool) => tool.id)).size !== cliIds.length ||
		installed.some(
			(tool) =>
				!cliIds.includes(tool.id) ||
				!["installed", "reused"].includes(tool.status) ||
				typeof tool.binDir !== "string",
		)
	)
		throw new Error("CLI 安装脚本返回了无效结果。");
	return { bindings: [...bindings, ...installed] };
}
