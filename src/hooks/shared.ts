// session-start / user-prompt-submit hooks 的公共守卫工具。
import {
	appendFileSync,
	existsSync,
	readFileSync,
	readdirSync,
	realpathSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { rewriteSkillRefs } from "../utils/skill-refs.js";

// 非 claude-code 平台的 hook 脚本安装目录（与各 src/platforms/*.ts 中
// copyHookScripts 的目标目录一致）。
const NON_CLAUDE_PLATFORM_DIRS = [".codex/", ".cursor/", ".qoder/"];

/**
 * 按平台重写 hook 注入文本里的 skill 交叉引用。
 *
 * .superharness/ 是多平台共享目录（同一项目可同时 init 多个平台），
 * 其内容（using-superharness 指南、workflow.md 等）在 init 时无法按平台
 * 改写——只能在 hook 运行时，根据 hook 脚本自身的安装路径判断当前平台，
 * 再决定是否把 claude 命名空间形式的 skill 引用（如 superharness:go）
 * 转成前缀形式（superharness-go）。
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
 * 路径含 .cursor/ 视为 Cursor 原生宿主；其余（.claude/、.codex/、.qoder/
 * 或无法判别）一律归入 claude 输出协议（codex/qoder 装置沿用 claude 协议，
 * 机制同 adaptForPlatform 的 argv[1] 判别）。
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
	const startDir =
		(input.cwd as string) ||
		process.env.CLAUDE_PROJECT_DIR ||
		process.env.CURSOR_PROJECT_DIR ||
		process.cwd();
	let current = resolve(startDir);
	while (true) {
		if (existsSync(join(current, ".superharness"))) return current;
		const parent = dirname(current);
		if (parent === current) return startDir;
		current = parent;
	}
}

// 路径实际不存在或无法解析时返回 null
function toRealpath(p: string): string | null {
	try {
		return realpathSync(p);
	} catch {
		return null;
	}
}

interface ActiveTaskJson {
	status?: string;
	worktree_path?: string | null;
}

export interface TaskRuntimeContext {
	taskDir: string;
}

/** 终态任务（completed / discarded）不再参与 active task 定位与面包屑注入 */
export function isTaskFinished(status?: string): boolean {
	return status === "completed" || status === "discarded";
}

function pathMatchesProject(path: unknown, projectReal: string): boolean {
	return typeof path === "string" && toRealpath(path) === projectReal;
}

/**
 * 定位当前 runtime：任务级 worktree_path 归一化匹配当前目录。
 * 多个无路径候选视为歧义，避免 hook 错误归因。
 */
export function resolveTaskRuntimeContext(
	projectDir: string,
): TaskRuntimeContext | null {
	const tasksRoot = join(projectDir, ".superharness", "tasks");
	let entries: string[];
	try {
		entries = readdirSync(tasksRoot).sort();
	} catch {
		return null;
	}
	const projectReal = toRealpath(projectDir) ?? projectDir;
	const pathMatches: TaskRuntimeContext[] = [];
	const emptyCandidates: TaskRuntimeContext[] = [];
	for (const entry of entries) {
		let task: ActiveTaskJson;
		try {
			task = JSON.parse(
				readFileSync(join(tasksRoot, entry, "task.json"), "utf-8"),
			) as ActiveTaskJson;
		} catch {
			continue;
		}
		if (isTaskFinished(task.status)) continue;
		const taskDir = join(".superharness", "tasks", entry);
		if (pathMatchesProject(task.worktree_path, projectReal)) {
			pathMatches.push({ taskDir });
		} else if (!task.worktree_path) {
			emptyCandidates.push({ taskDir });
		}
	}
	if (pathMatches.length === 1) return pathMatches[0];
	if (pathMatches.length > 1) return null;
	return emptyCandidates.length === 1 ? emptyCandidates[0] : null;
}

/**
 * 扫描 .superharness/tasks/*\/task.json 定位当前会话所属任务。
 * 规则 a：worktree_path 归一化后等于 projectDir → 命中（worktree 现场）。
 * 规则 b：规则 a 无命中且恰好一个候选无 worktree_path → 命中（worktree 创建前）。
 * 规则 c：零候选或多候选歧义 → null（宁可静默，不注错任务的纪律）。
 * worktree_path 非空但目录不存在（worktree 已 discard）的候选直接排除。
 */
export function resolveActiveTask(projectDir: string): string | null {
	return resolveTaskRuntimeContext(projectDir)?.taskDir ?? null;
}

export interface WriteTraceOptions {
	projectDir: string;
	taskDir: string;
	phase: string;
	event: string;
	detail: string;
	// 可选维度：task 编号 / 第几轮 / 指向 sdd 详情文件的相对路径 / 档位
	task?: number;
	round?: number;
	ref?: string;
	profile?: string;
	taskId?: string;
	status?: string;
	reason?: string;
}

export function writeTrace(opts: WriteTraceOptions): void {
	const entry = JSON.stringify({
		ts: new Date().toISOString(),
		phase: opts.phase,
		event: opts.event,
		detail: opts.detail,
		// JSON.stringify 会丢弃 undefined 值的键，天然满足「不落键」
		task: opts.task,
		round: opts.round,
		ref: opts.ref,
		profile: opts.profile,
		taskId: opts.taskId,
		status: opts.status,
		reason: opts.reason,
	});
	try {
		appendFileSync(
			join(opts.projectDir, opts.taskDir, "trace.jsonl"),
			`${entry}\n`,
		);
	} catch {
		// trace 目录可能不存在；静默跳过
	}
}
