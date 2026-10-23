import { join } from "node:path";
import type { ToolkitPlatform } from "./catalog.js";
import { type InstallContext, installRoot } from "./state.js";

export function mcpConfigPaths(
	context: InstallContext,
	platform: ToolkitPlatform,
) {
	const root = installRoot(context);
	if (platform === "codex") return [join(root, ".codex", "config.toml")];
	if (platform === "cursor") return [join(root, ".cursor", "mcp.json")];
	if (context.scope === "project") return [join(root, ".mcp.json")];
	if (platform === "claude-code") return [join(root, ".claude.json")];
	return [
		join(root, ".qoder", "settings.json"),
		join(root, ".qoder", "mcp.json"),
	];
}
