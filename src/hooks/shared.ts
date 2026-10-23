// session-start / user-prompt-submit hooks 的公共守卫工具。
import { readFileSync } from "node:fs";
import { resolveWorkingContext } from "../utils/project-context.js";
import { rewriteSkillRefs } from "../utils/skill-refs.js";

// 非 claude-code 平台的 hook 脚本安装目录（与各 src/platforms/*.ts 中
// copyHookScripts 的目标目录一致）。
const NON_CLAUDE_PLATFORM_DIRS = [".codex/", ".cursor/", ".qoder/"];

/**
 * 按平台重写 hook 注入文本里的 skill 交叉引用。
 *
 * .superharness/ 是多平台共享目录（同一项目可同时 init 多个平台），
 * 其内容（using-superharness 指南与 spec 索引）在 init 时无法按平台
 * 改写——只能在 hook 运行时，根据 hook 脚本自身的安装路径判断当前平台，
 * 再决定是否把 claude 命名空间形式的 skill 引用转成前缀形式。
 *
 * 平台判断依据 process.argv[1]（hook 脚本自身的路径）：路径含 .claude/
 * 或不含任何已知平台目录（例如单测直接调用）时原样返回；含 .codex/、
 * .cursor/、.qoder/ 时视为非 claude 平台，执行重写。
 */
export function adaptForPlatform(content: string): string {
	const scriptPath = process.argv[1] || "";
	const isNonClaudePlatform = NON_CLAUDE_PLATFORM_DIRS.some((dir) =>
		scriptPath.includes(dir),
	);
	return isNonClaudePlatform ? rewriteSkillRefs(content) : content;
}

export type HookHost = "claude" | "cursor";

/**
 * 按 hook 脚本自身的安装路径判别当前宿主。
 * 路径含 .cursor/ 视为 Cursor 原生宿主；其余（.claude/、.codex/、.qoder/、
 * 无法判别）一律归入 claude 输出协议（codex/qoder
 * 装置沿用 claude 协议，机制同 adaptForPlatform 的 argv[1] 判别）。
 */
export function detectHookHost(scriptPath: string): HookHost {
	return scriptPath.includes(".cursor/") ? "cursor" : "claude";
}

/**
 * 双执行守卫：Cursor 第三方兼容层会自动加载 `.claude/settings.json` 的
 * hooks 并映射执行，导致 `.claude/` 装置的 hook 脚本在 Cursor 环境下与
 * `.cursor/` 原生装置的脚本重复触发。仅当脚本自身是 `.claude/` 装置、
 * 且进程环境存在明确的 Cursor 信号（CURSOR_PROJECT_DIR 或 CURSOR_VERSION）
 * 时才让位退出——判据刻意保守，避免误伤非 Cursor 环境下的正常 claude 装置。
 */
export function shouldYieldToCursor(
	scriptPath: string,
	env: NodeJS.ProcessEnv,
): boolean {
	return (
		scriptPath.includes(".claude/") &&
		Boolean(env.CURSOR_PROJECT_DIR || env.CURSOR_VERSION)
	);
}

export function hooksDisabled(): boolean {
	return process.env.SUPERHARNESS_HOOKS === "0";
}

export function parseStdinPayload(raw: string): Record<string, unknown> | null {
	if (!raw.trim()) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			!Array.isArray(parsed)
		) {
			return parsed as Record<string, unknown>;
		}
		return null;
	} catch {
		return null;
	}
}

export function readStdinJson(): Record<string, unknown> | null {
	try {
		// fd 0：比 /dev/stdin 更具可移植性；空输入返回 ""
		const raw = readFileSync(0, "utf-8");
		return parseStdinPayload(raw);
	} catch {
		return null;
	}
}

export function getProjectDir(input: Record<string, unknown>): string {
	return resolveWorkingContext(input).projectDir;
}
