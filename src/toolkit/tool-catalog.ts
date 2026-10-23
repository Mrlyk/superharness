import cliTools from "../../scripts/cli-dependencies.json";

export interface McpTool {
	id: string;
	kind: "mcp";
	url: string;
	authorization: string;
}
export interface PackageTool {
	id: string;
	kind: "npm";
	package: string;
	version: string;
	exact?: boolean;
	minimumNode?: string;
	registry: string;
	bin: { name: string; path: string; versionArgs: string[] };
	mcp?: { args: string[]; startupTimeoutSec?: number };
	authorization?: string;
}
export type ToolDependency = McpTool | PackageTool;

const tools: ToolDependency[] = cliTools as PackageTool[];

export function toolDependency(id: string): ToolDependency {
	const tool = tools.find((entry) => entry.id === id);
	if (!tool) throw new Error(`未知工具依赖: ${id}`);
	return tool;
}
