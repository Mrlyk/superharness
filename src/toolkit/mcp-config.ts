import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	type ParseError,
	applyEdits,
	modify,
	parse as parseJson,
} from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import type { ToolkitPlatform } from "./catalog.js";
import { mcpConfigPaths } from "./mcp-paths.js";
import { type InstallContext, installRoot } from "./state.js";
import {
	type McpTool,
	type PackageTool,
	toolDependency,
} from "./tool-catalog.js";
import type { ToolBinding } from "./tool-packages.js";
import { type FileChange, assertSafeTarget } from "./transaction.js";

function object(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

type McpDependency =
	| McpTool
	| (PackageTool & { mcp: NonNullable<PackageTool["mcp"]> });

function packageMcp(tool: McpDependency): tool is PackageTool & {
	mcp: NonNullable<PackageTool["mcp"]>;
} {
	return tool.kind === "npm";
}

function packageCommandMatches(command: unknown, tool: PackageTool): boolean {
	return (
		typeof command === "string" &&
		(command === tool.bin.name || command.endsWith(`/${tool.bin.name}`))
	);
}

function equivalent(value: unknown, tool: McpDependency): boolean {
	if (!object(value) || value.enabled === false || value.disabled === true)
		return false;
	if (packageMcp(tool)) {
		if (!Array.isArray(value.args)) return false;
		const args = value.args.filter(
			(arg): arg is string => typeof arg === "string",
		);
		const requiredArgs = tool.mcp.args;
		const direct =
			packageCommandMatches(value.command, tool) &&
			requiredArgs.every((arg) => args.includes(arg));
		const npx =
			typeof value.command === "string" &&
			value.command.endsWith("npx") &&
			args.includes(`${tool.package}@${tool.version}`) &&
			requiredArgs.every((arg) => args.includes(arg));
		return direct || npx;
	}
	if (
		value.url === tool.url &&
		value.command === undefined &&
		value.args === undefined &&
		(!value.type || value.type === "http")
	)
		return true;
	return (
		value.url === undefined &&
		(!value.type || value.type === "stdio") &&
		typeof value.command === "string" &&
		Array.isArray(value.args) &&
		value.args.includes(tool.url) &&
		(value.command.endsWith("mcp-remote") ||
			value.args.some(
				(arg) => typeof arg === "string" && /^mcp-remote(?:@|$)/.test(arg),
			))
	);
}

function mergeServer(
	source: string,
	input: { path: string; toml: boolean; tool: McpDependency },
) {
	const { path, toml, tool } = input;
	const errors: ParseError[] = [];
	let config: unknown;
	try {
		config = toml
			? parseToml(source)
			: parseJson(source || "{}", errors, { allowTrailingComma: true });
	} catch {
		throw new Error(`MCP 配置格式无效，已保留: ${path}`);
	}
	if (errors.length || !object(config))
		throw new Error(`MCP 配置格式无效，已保留: ${path}`);
	const key = toml ? "mcp_servers" : "mcpServers";
	const servers = config[key];
	if (servers !== undefined && !object(servers))
		throw new Error(`MCP 服务列表格式无效，已保留: ${path}`);
	const existing = (servers as Record<string, unknown> | undefined)?.[tool.id];
	if (existing !== undefined) {
		if (!equivalent(existing, tool))
			throw new Error(`MCP ${tool.id} 已有不同配置或已禁用，请先检查: ${path}`);
		return source;
	}
	const server = packageMcp(tool)
		? {
				command: commandPlaceholder(tool.id),
				args: tool.mcp.args,
			}
		: { type: "http", url: tool.url };
	if (!toml)
		return applyEdits(
			source || "{}\n",
			modify(source || "{}\n", [key, tool.id], server, {
				formattingOptions: { insertSpaces: true, tabSize: 2 },
			}),
		);
	const fields = packageMcp(tool)
		? [
				`command = ${JSON.stringify(commandPlaceholder(tool.id))}`,
				`args = ${JSON.stringify(tool.mcp.args)}`,
				...(tool.mcp.startupTimeoutSec
					? [`startup_timeout_sec = ${tool.mcp.startupTimeoutSec}`]
					: []),
			]
		: [`url = ${JSON.stringify(tool.url)}`];
	const next = `${source}${source.endsWith("\n") ? "" : "\n"}\n[mcp_servers.${tool.id}]\n${fields.join("\n")}\n`;
	try {
		parseToml(next);
	} catch {
		throw new Error(`无法安全扩展 MCP TOML 表，请先检查: ${path}`);
	}
	return next;
}

function commandPlaceholder(id: string): string {
	return `__SUPERHARNESS_MCP_COMMAND_${id}__`;
}

export function bindMcpCommands(
	changes: FileChange[],
	bindings: ToolBinding[],
): FileChange[] {
	return changes.map((change) => {
		if (change.content === undefined) return change;
		let content = change.content;
		for (const binding of bindings) {
			if (!binding.binDir) continue;
			const tool = toolDependency(binding.id);
			if (tool.kind !== "npm" || !tool.mcp) continue;
			content = content.replaceAll(
				JSON.stringify(commandPlaceholder(tool.id)),
				JSON.stringify(join(binding.binDir, tool.bin.name)),
			);
		}
		return content === change.content ? change : { ...change, content };
	});
}

/** 按目标文件合并，Qoder settings 与 hooks、共享 .mcp.json 只提交一次。 */
export function prepareMcpChanges(
	context: InstallContext,
	selections: { platform: ToolkitPlatform; tools: string[] }[],
	changes: FileChange[],
): FileChange[] {
	const result = new Map(changes.map((change) => [change.target, change]));
	const prepared = new Set<string>();
	for (const { platform, tools } of selections) {
		for (const id of new Set(tools)) {
			const tool = toolDependency(id);
			if (tool.kind !== "mcp" && !tool.mcp) continue;
			const mcpTool = tool as McpDependency;
			for (const path of mcpConfigPaths(context, platform)) {
				const key = `${path}\0${id}`;
				if (prepared.has(key)) continue;
				prepared.add(key);
				assertSafeTarget(installRoot(context), path);
				const original = existsSync(path) ? readFileSync(path, "utf8") : null;
				const prior = result.get(path)?.content ?? original ?? "";
				const content = mergeServer(prior, {
					path,
					tool: mcpTool,
					toml: platform === "codex",
				});
				result.set(path, {
					target: path,
					content,
					mode: 0o600,
					expectedContent:
						result.get(path)?.expectedContent !== undefined
							? result.get(path)?.expectedContent
							: original,
				});
			}
		}
	}
	return [...result.values()];
}
