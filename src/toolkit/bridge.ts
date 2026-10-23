import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type ParseError, applyEdits, modify, parse } from "jsonc-parser";
import type { ToolkitPlatform } from "./catalog.js";
import { mergeHookEvent } from "./hook-jsonc.js";
import { type InstallContext, installRoot } from "./state.js";

export function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}
export function helperCommand(context: InstallContext): string {
	const normal = join(context.userDir, ".local", "share", "superharness");
	return context.stateDir === normal && context.userDir === homedir()
		? 'sh "$HOME/.local/share/superharness/bin/superharness"'
		: `sh ${shellQuote(join(context.stateDir, "bin", "superharness"))}`;
}

type Config = {
	version?: number;
	hooks?: Record<string, unknown[]>;
	[key: string]: unknown;
};
export interface BridgeChange {
	path: string;
	value: Config;
	original: string | null;
	content: string;
}

export function prepareBridges(
	context: InstallContext,
	input: { platforms: readonly ToolkitPlatform[]; remove?: boolean },
): BridgeChange[] {
	return input.platforms.map((platform) => {
		const host = platform === "claude-code" ? ".claude" : `.${platform}`;
		const path = join(
			installRoot(context),
			host,
			platform === "codex" || platform === "cursor"
				? "hooks.json"
				: "settings.json",
		);
		const original = existsSync(path) ? readFileSync(path, "utf8") : null;
		const errors: ParseError[] = [];
		const config: Config = parse(original ?? "{}", errors, {
			allowTrailingComma: true,
		});
		if (
			errors.length ||
			!config ||
			Array.isArray(config) ||
			typeof config !== "object" ||
			(config.hooks &&
				(typeof config.hooks !== "object" || Array.isArray(config.hooks)))
		)
			throw new Error(`无法解析宿主配置，已保留: ${path}`);
		let content = original ?? "{}\n";
		const command = `${helperCommand(context)} context --platform ${platform}`;
		const legacy = `${helperCommand(context)} observe hook --platform ${platform}`;
		const active =
			platform === "cursor"
				? ["sessionStart", "beforeSubmitPrompt"]
				: platform === "qoder"
					? ["UserPromptSubmit"]
					: ["SessionStart", "UserPromptSubmit"];
		// Remove only our old collection entries, retaining user commands and comments.
		const events = new Set([...Object.keys(config.hooks ?? {}), ...active]);
		for (const event of events) {
			for (const owned of [legacy, command]) {
				const entries = parse(content).hooks?.[event] ?? [];
				if (!Array.isArray(entries))
					throw new Error(`无法解析宿主事件 ${event}，已保留: ${path}`);
				const append =
					!input.remove && owned === command && active.includes(event)
						? platform === "cursor"
							? { command }
							: { hooks: [{ type: "command", command, timeout: 5 }] }
						: undefined;
				content = mergeHookEvent(content, {
					event,
					entries,
					command: owned,
					cursor: platform === "cursor",
					append,
					empty: false,
				});
			}
		}
		if (platform === "cursor")
			content = applyEdits(
				content,
				modify(content, ["version"], 1, {
					formattingOptions: { insertSpaces: true, tabSize: 2 },
				}),
			);
		return { path, value: parse(content), original, content };
	});
}
