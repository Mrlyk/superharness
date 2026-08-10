/**
 * UserPromptSubmit hook：注入逐回合的 workflow-state 面包屑。
 * SoT：task.json 决定「在哪」（phase/sprint）；workflow.md 的 state 块
 * 决定「该干什么」。用逐回合提示取代已移除的 Ralph Loop block 式强制
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTaskNotification } from "../utils/task-notification.js";
import {
	buildLearnNudge,
	recordUserPromptObservation,
} from "./learn-observe.js";
import {
	adaptForPlatform,
	detectHookHost,
	getProjectDir,
	hooksDisabled,
	isTaskFinished,
	readStdinJson,
	resolveTaskRuntimeContext,
	shouldYieldToCursor,
	writeTrace,
} from "./shared.js";

function readJson<T>(path: string): T | null {
	try {
		return JSON.parse(readFileSync(path, "utf-8")) as T;
	} catch {
		return null;
	}
}

const MAX_BLOCK_LENGTH = 2000;

// 转义正则元字符：phase/profile 均来自用户可编辑的 task.json
function escapeRegex(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchStateBlock(workflowMd: string, key: string): string {
	const m = workflowMd.match(
		new RegExp(
			String.raw`<!--\s*\[workflow-state:${escapeRegex(key)}\]([\s\S]*?)-->`,
		),
	);
	if (!m) return "";
	const block = m[1].trim();
	if (block.length > MAX_BLOCK_LENGTH) {
		return `${block.slice(0, MAX_BLOCK_LENGTH)}\n[...truncated]`;
	}
	return block;
}

// profile 非空且非 "full" 时优先查 {phase}@{profile} 块，
// 未命中回落 {phase} 块 —— 回落方向永远是更严的 full 纪律
function extractStateBlock(
	workflowMd: string,
	phase: string,
	profile?: string,
): string {
	if (profile && profile !== "full") {
		const block = matchStateBlock(workflowMd, `${phase}@${profile}`);
		if (block) return block;
	}
	return matchStateBlock(workflowMd, phase);
}

interface TaskState {
	status?: string;
	phase?: string;
	profile?: string;
	sprint?: { current?: number; total?: number };
}

interface PendingVerification {
	failures?: string[];
}

export function buildBreadcrumb(projectDir: string): string {
	const runtime = resolveTaskRuntimeContext(projectDir);
	if (!runtime) return "";
	const task = readJson<TaskState>(
		join(projectDir, runtime.taskDir, "task.json"),
	);
	if (!task || isTaskFinished(task.status) || !task.phase) return "";
	// 归一化脏值：task.json 手改后 profile 可能非 string，按缺失处理（与 writeUserPromptTrace 的 typeof 守卫对齐）
	const profile = typeof task.profile === "string" ? task.profile : undefined;

	const lines: string[] = [];
	const workflowPath = join(projectDir, ".superharness", "workflow.md");
	if (existsSync(workflowPath)) {
		const block = extractStateBlock(
			readFileSync(workflowPath, "utf-8"),
			task.phase,
			profile,
		);
		if (block) {
			const profileTag = profile && profile !== "full" ? ` [${profile}]` : "";
			lines.push(
				`[superharness workflow-state] Phase: ${task.phase}${profileTag}`,
			);
			if (task.sprint) {
				lines.push(
					`Sprint: ${task.sprint.current ?? "?"}/${task.sprint.total ?? "?"}`,
				);
			}
			lines.push(block);
		}
	}

	// Gate check: plan 阶段 e2e-gen gate check 留痕检查
	// plan.md 已存在说明 plan 写完了。三种留痕任一存在即止血：
	// e2e-cases.yaml（已生成）、e2e:skipped（gate 未过或用户在 handoff 拒绝）、
	// e2e:gate-passed（gate 已过，等待用户在 Execution Handoff 决定是否生成）
	if (task.phase === "plan" && (!profile || profile === "full")) {
		const planExists = existsSync(join(projectDir, runtime.taskDir, "plan.md"));
		const e2eCasesExists = existsSync(
			join(projectDir, runtime.taskDir, "e2e-cases.yaml"),
		);
		let e2eResolved = false;
		try {
			const trace = readFileSync(
				join(projectDir, runtime.taskDir, "trace.jsonl"),
				"utf-8",
			);
			e2eResolved =
				trace.includes('"event":"e2e:skipped"') ||
				trace.includes('"event":"e2e:gate-passed"');
		} catch {
			// trace.jsonl 不存在或不可读，视为未留痕
		}
		if (planExists && !e2eCasesExists && !e2eResolved) {
			lines.push(
				'[GATE CHECK] ⚠️ plan.md 已存在，但 trace 无 e2e:gate-passed / e2e:skipped 记录，e2e-cases.yaml 也不存在。你是否已调用 superharness:e2e-gen 执行 gate check？如果没有，现在调用。gate check 只判定不生成：gate 不通过时写 e2e:skipped 留痕；gate 通过时写 e2e:gate-passed，由 Execution Handoff 菜单的 "Generate E2E cases" 选项交用户决定是否生成。',
			);
		}
	}

	// Gate check: plan 阶段源代码已被修改（说明 agent 可能绕过了 phase 限制）
	if (task.phase === "plan" && (!profile || profile === "full")) {
		try {
			const dirty = execSync("git diff --name-only", {
				cwd: projectDir,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
				timeout: 3000,
			}).trim();
			if (dirty) {
				// 检查是否有 .superharness/ 之外的文件被修改
				const srcDirty = dirty
					.split("\n")
					.filter((f) => !f.startsWith(".superharness/"));
				if (srcDirty.length > 0) {
					lines.push(
						`[PHASE VIOLATION] ⚠️ Source files modified while still in "${task.phase}" phase: ${srcDirty.slice(0, 3).join(", ")}${srcDirty.length > 3 ? ` (+${srcDirty.length - 3} more)` : ""}. You MUST NOT write implementation code until phase reaches "implement". Revert these changes and complete the current phase first (plan → implement).`,
					);
				}
			}
		} catch {
			// git 不可用或超时，静默跳过
		}
	}

	const pending = readJson<PendingVerification>(
		join(projectDir, runtime.taskDir, "pending-verification.json"),
	);
	if (pending?.failures?.length) {
		lines.push(
			`注意: 上轮验证未通过 — ${pending.failures.join("; ")}。修复并重跑验证后才能推进。`,
		);
	}
	return lines.join("\n");
}

const USER_PROMPT_DETAIL_LENGTH = 200;

/**
 * 记录用户干预时刻。sdd 连续执行下，implement/check 阶段用户开口
 * 即人工下场信号（打回 / 补规范 / 裁决）—— git 与其他 hook 均无此信号。
 */
export function writeUserPromptTrace(
	projectDir: string,
	userPrompt: string,
): void {
	if (!userPrompt.trim()) return;
	const runtime = resolveTaskRuntimeContext(projectDir);
	if (!runtime) return;
	const task = readJson<TaskState>(
		join(projectDir, runtime.taskDir, "task.json"),
	);
	if (!task || isTaskFinished(task.status)) return;
	const notification = parseTaskNotification(userPrompt);
	writeTrace({
		projectDir,
		taskDir: runtime.taskDir,
		phase: task.phase || "unknown",
		event: notification ? "agent:notification" : "user:prompt",
		detail: (notification?.detail ?? userPrompt.trim()).slice(
			0,
			USER_PROMPT_DETAIL_LENGTH,
		),
		taskId: notification?.taskId,
		status: notification?.status,
		reason: notification?.reason,
		// full 与缺失（含非 string 的脏值）一律不落键
		profile:
			typeof task.profile === "string" && task.profile !== "full"
				? task.profile
				: undefined,
	});
}

/** 构建 UserPromptSubmit 的输出对象。hookEventName 固定为 "UserPromptSubmit"。 */
export function buildOutput(breadcrumb: string) {
	return {
		hookSpecificOutput: {
			hookEventName: "UserPromptSubmit",
			additionalContext: breadcrumb,
		},
	};
}

/** 逐回合注入内容由 workflow 面包屑与可选的 LEARN GATE 提示组成。 */
export function composeTurnContext(
	projectDir: string,
	promptRef?: string,
): string {
	const refContext = promptRef
		? `[LEARN PROMPT REF] 当前 user:prompt 的 ref 为 ${promptRef}。若本轮产生 learn:signal，必须写入同一 ref。`
		: "";
	return [buildBreadcrumb(projectDir), refContext, buildLearnNudge(projectDir)]
		.filter(Boolean)
		.join("\n");
}

function main(): void {
	// 逐回合 hook：绝不 crash 或刷屏 stderr；任何错误都静默失败
	try {
		if (hooksDisabled()) process.exit(0);
		const scriptPath = process.argv[1] || "";
		// .claude/ 装置在 Cursor 兼容层双跑环境下让位，退出必须先于任何 trace/learn 写入
		if (shouldYieldToCursor(scriptPath, process.env)) process.exit(0);
		const input = readStdinJson();
		if (!input) process.exit(0);
		const projectDir = getProjectDir(input);
		const prompt = (input.prompt as string) || "";
		writeUserPromptTrace(projectDir, prompt);
		const promptRef = recordUserPromptObservation({
			projectDir,
			prompt,
			transcriptPath:
				typeof input.transcript_path === "string"
					? input.transcript_path
					: undefined,
		});
		// cursor 原生装置：trace/learn 记录照常，但 beforeSubmitPrompt 不支持
		// context 注入，静默退出（不执行 composeTurnContext，省开销；无 stdout，Cursor fail-open）
		if (detectHookHost(scriptPath) === "cursor") process.exit(0);
		const context = composeTurnContext(projectDir, promptRef ?? undefined);
		if (!context) process.exit(0);
		process.stdout.write(
			JSON.stringify(buildOutput(adaptForPlatform(context))),
		);
	} catch {
		process.exit(0);
	}
}

// 守卫：测试会 import 本模块；Vitest 会设置 VITEST=true。生产环境无条件执行 main()。
if (process.env.VITEST !== "true") {
	main();
}
