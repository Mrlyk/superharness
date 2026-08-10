import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { logWarn } from "./log.js";

export interface HookEntry {
	matcher?: string;
	// command 是可选的：从用户编辑过的配置解析出的条目可能没有它
	hooks: Array<{ type: string; command?: string; timeout?: number }>;
}

/**
 * 从 command 中提取引用的 .js 脚本文件名（如 "session-start.js"）。
 * 托管命令的路径形态会随版本迁移（相对路径 → "${CLAUDE_PROJECT_DIR}" /
 * git-root 绝对路径），但脚本文件名稳定，用它跨形态识别同一托管脚本。
 */
function scriptNamesOf(command: string): string[] {
	return command.match(/[\w.-]+\.js\b/g) ?? [];
}

/** 删除精确匹配的托管 command，保留同事件中的用户 hook 与链式自定义命令。 */
export function removeHookCommands(
	configPath: string,
	managedCommands: ReadonlySet<string>,
): void {
	if (!existsSync(configPath)) return;
	try {
		const config = JSON.parse(readFileSync(configPath, "utf-8")) as {
			hooks?: Record<string, HookEntry[]>;
		};
		if (!config.hooks) return;
		let changed = false;
		for (const [eventName, entries] of Object.entries(config.hooks)) {
			if (!Array.isArray(entries)) continue;
			let eventChanged = false;
			const normalized: HookEntry[] = [];
			for (const entry of entries) {
				// 用户手编的条目可能缺 hooks 数组：原样保留，逐条容错而非整体放弃清理
				if (!Array.isArray(entry?.hooks)) {
					normalized.push(entry);
					continue;
				}
				const kept = entry.hooks.filter(
					(hook) => !hook?.command || !managedCommands.has(hook.command),
				);
				if (kept.length === entry.hooks.length) {
					normalized.push(entry);
					continue;
				}
				eventChanged = true;
				if (kept.length > 0) {
					normalized.push({ ...entry, hooks: kept });
				}
			}
			if (eventChanged) {
				if (normalized.length === 0) {
					delete config.hooks[eventName];
				} else {
					config.hooks[eventName] = normalized;
				}
				changed = true;
			}
		}
		if (changed) {
			writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
		}
	} catch {
		// 无效 JSON 由后续 mergeHookConfig 的既有兜底处理。
	}
}

/**
 * 把 hook 条目合并进 settings.json 或 hooks.json 文件。
 * 未安装则追加；已安装则原地替换为新值（matcher/timeout/hooks 均取新值），
 * 这样升级时才能把旧的 matcher/command 同步成最新版本，而不是永久跳过。
 * 同一事件下用户自有的条目（不含我们任何 command 的条目）保持原位不动。
 */
export function mergeHookConfig(
	configPath: string,
	hookEntries: Record<string, HookEntry[]>,
	isHooksJson = false,
): void {
	let config: Record<string, unknown> = {};
	if (existsSync(configPath)) {
		try {
			config = JSON.parse(readFileSync(configPath, "utf-8"));
		} catch {
			logWarn(`无法解析已有 ${configPath}，将创建新文件`);
		}
	}

	if (isHooksJson && !config.version) {
		config.version = 1;
	}

	const hooks = (config.hooks || {}) as Record<string, HookEntry[]>;

	for (const [eventName, newEntries] of Object.entries(hookEntries)) {
		const existing = (hooks[eventName] || []) as HookEntry[];

		// 本次要写入的 command 集合（同一事件下可能有多条，如 PreToolUse 的
		// Task/Agent 两个 matcher）。
		const newCommands = newEntries.flatMap(
			(e) => e.hooks?.map((h) => h.command) ?? [],
		);

		// 所有权判定用精确匹配：command 与我们要写入的完全一致才视为"我们的"。
		// 若某条目引用了同一脚本文件但命令全串不相等（用户做过链式改造，如
		// "node .../subagent-stop.js && node custom.js"，或旧版本相对路径命令
		// 被链式改造后残留），无法安全替换也不能追加（会双重执行），
		// 该事件整体跳过更新并提示用户手动核对。按脚本文件名而非命令全串
		// 判定，是因为托管命令的路径形态会随版本变化，文件名不会。
		const newScriptNames = new Set(
			newCommands.flatMap((c) => (c === undefined ? [] : scriptNamesOf(c))),
		);
		const hasCustomized = existing.some((e) =>
			e.hooks?.some((h) => {
				if (h.command === undefined) return false;
				if (newCommands.includes(h.command)) return false;
				return scriptNamesOf(h.command).some((n) => newScriptNames.has(n));
			}),
		);
		if (hasCustomized) {
			logWarn(
				`检测到自定义 superharness hook 条目（${eventName}），未自动更新，请手动核对 matcher`,
			);
			hooks[eventName] = existing;
			continue;
		}

		// 精确等于任一 newCommand 的条目视为"我们的"，整体丢弃后由 newEntries
		// 替换（原地更新 matcher/timeout 等字段）；其余为用户自有条目，保留原位。
		const theirs = existing.filter(
			(e) =>
				!e.hooks?.some((h) =>
					newCommands.some((c) => c !== undefined && h.command === c),
				),
		);

		hooks[eventName] = [...theirs, ...newEntries];
	}

	config.hooks = hooks;

	mkdirSync(dirname(configPath), { recursive: true });
	writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
}

/** Cursor 原生 hooks.json 的扁平条目形态：无 type 字段，无嵌套 hooks 数组。 */
export interface CursorHookEntry {
	command: string;
	timeout?: number;
}

/**
 * 把 hook 条目合并进 Cursor 原生 hooks.json（version:1 + 扁平条目 schema）。
 * 所有权纪律与 mergeHookConfig 一致：精确匹配的托管条目原地替换，用户自有
 * 条目保留原位，链式改造条目触发整事件跳过并告警。
 */
export function mergeCursorHookConfig(
	configPath: string,
	hookEntries: Record<string, CursorHookEntry[]>,
): void {
	let config: { version?: number; hooks?: Record<string, CursorHookEntry[]> } =
		{};
	if (existsSync(configPath)) {
		try {
			config = JSON.parse(readFileSync(configPath, "utf-8"));
		} catch {
			logWarn(`无法解析已有 ${configPath}，将创建新文件`);
		}
	}

	config.version ??= 1;

	const hooks = config.hooks ?? {};

	for (const [eventName, newEntries] of Object.entries(hookEntries)) {
		const existingRaw = hooks[eventName];
		const existing = Array.isArray(existingRaw) ? existingRaw : [];

		const newCommands = newEntries.map((e) => e.command);
		const newScriptNames = new Set(newCommands.flatMap(scriptNamesOf));

		const hasCustomized = existing.some((e) => {
			if (!e?.command) return false;
			if (newCommands.includes(e.command)) return false;
			return scriptNamesOf(e.command).some((n) => newScriptNames.has(n));
		});
		if (hasCustomized) {
			logWarn(
				`检测到自定义 superharness hook 条目（${eventName}），未自动更新，请手动核对`,
			);
			hooks[eventName] = existing;
			continue;
		}

		const theirs = existing.filter(
			(e) => !e?.command || !newCommands.includes(e.command),
		);

		hooks[eventName] = [...theirs, ...newEntries];
	}

	config.hooks = hooks;

	mkdirSync(dirname(configPath), { recursive: true });
	writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
}
