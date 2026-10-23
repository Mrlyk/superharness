import { logWarn } from "../utils/log.js";
import { setupClaudeCode } from "./claude-code.js";
import { setupCodex } from "./codex.js";
import { setupCursor } from "./cursor.js";
import { setupQoder } from "./qoder.js";

export const PLATFORMS = [
	"claude-code",

	"codex",
	"cursor",
	"qoder",
	"gemini",
	"copilot",
] as const;

export type Platform = (typeof PLATFORMS)[number];

export function setupPlatform(
	platform: Platform,
	projectDir: string,
	source: string | { packageRoot: string; installSkills: boolean },
): void {
	const packageRoot = typeof source === "string" ? source : source.packageRoot;
	const installSkills =
		typeof source === "string" ? true : source.installSkills;
	switch (platform) {
		case "claude-code":
			setupClaudeCode(projectDir, packageRoot, installSkills);
			break;
		case "codex":
			setupCodex(projectDir, packageRoot, installSkills);
			break;
		case "qoder":
			setupQoder(projectDir, packageRoot, installSkills);
			break;
		case "cursor":
			setupCursor(projectDir, packageRoot, installSkills);
			break;
		case "gemini":
			logWarn("Gemini CLI: Markdown→TOML 转换待开发 (Phase 4)");
			break;
		case "copilot":
			logWarn("GitHub Copilot: 适配器待开发 (Phase 2)");
			break;
	}
}
