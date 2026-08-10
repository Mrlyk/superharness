import { randomUUID } from "node:crypto";
/**
 * learn 观察层：项目级 trace 记录、体积三道闸、learn-state、置信度触发门。
 * 项目级 .superharness/trace.jsonl 只收观察事件（user:prompt、agent:notification +
 * 主 agent 写入的 learn:signal）；task 目录下的 workflow trace 职责不变。
 * 活跃文件即未消费池：learn-summarizer / learn skill 消费后整体移入
 * trace.archive/（ECC 消费即归档模式），因此无需游标。
 */
import {
	appendFileSync,
	closeSync,
	existsSync,
	fstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	readSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseTaskNotification } from "../utils/task-notification.js";
import { resolveTaskRuntimeContext } from "./shared.js";

const SH_DIR = ".superharness";
const TRACE_FILE = "trace.jsonl";
const ARCHIVE_DIR = "trace.archive";
const STATE_FILE = "learn-state.json";
const LOCK_DIR = "learn-summarizer.lock";

function envInt(name: string, fallback: number): number {
	const value = Number.parseInt(process.env[name] || "", 10);
	return Number.isFinite(value) && value > 0 ? value : fallback;
}

// cursor 只装 learn skill，不接观察与自动触发。
const LEARN_EXCLUDED_PLATFORM_DIRS = [".cursor/"];

export function learnDisabled(): boolean {
	if (process.env.SUPERHARNESS_NO_LEARN === "1") return true;
	const scriptPath = process.argv[1] || "";
	return LEARN_EXCLUDED_PLATFORM_DIRS.some((dir) => scriptPath.includes(dir));
}

export interface LearnState {
	lastSummaryTs?: string;
	nudgedAt?: string;
	lastCleanupTs?: string;
}

export function readLearnState(projectDir: string): LearnState {
	try {
		return JSON.parse(
			readFileSync(join(projectDir, SH_DIR, STATE_FILE), "utf-8"),
		) as LearnState;
	} catch {
		return {};
	}
}

export function writeLearnState(projectDir: string, state: LearnState): void {
	try {
		writeFileSync(
			join(projectDir, SH_DIR, STATE_FILE),
			`${JSON.stringify(state, null, 2)}\n`,
		);
	} catch {
		// .superharness 不存在或不可写时静默跳过。
	}
}

const TAIL_BYTES = 32768;
const SUMMARY_LENGTH = 300;

/** 从 transcript 尾部提取最近一条 Claude 形态的 assistant 文本摘要。 */
export function extractLastAssistantSummary(
	transcriptPath: string,
): string | null {
	let fd: number | null = null;
	try {
		fd = openSync(transcriptPath, "r");
		const size = fstatSync(fd).size;
		const start = Math.max(0, size - TAIL_BYTES);
		const buffer = Buffer.alloc(size - start);
		readSync(fd, buffer, 0, buffer.length, start);
		const lines = buffer.toString("utf-8").split("\n");
		for (let index = lines.length - 1; index >= 0; index--) {
			const line = lines[index].trim();
			if (!line.includes('"assistant"')) continue;
			try {
				const entry = JSON.parse(line) as {
					type?: string;
					message?: { content?: unknown };
				};
				if (entry.type !== "assistant") continue;
				const content = entry.message?.content;
				const text = Array.isArray(content)
					? content
							.map((block) => {
								const value = (block as { text?: unknown }).text;
								return typeof value === "string" ? value : "";
							})
							.join(" ")
					: typeof content === "string"
						? content
						: "";
				const summary = text.replace(/\s+/g, " ").trim();
				if (summary) return summary.slice(0, SUMMARY_LENGTH);
			} catch {
				// 尾部截断产生的半行 JSON：继续向上找。
			}
		}
		return null;
	} catch {
		return null;
	} finally {
		if (fd !== null) closeSync(fd);
	}
}

/** 写侧轮转：活跃文件超限时整体移入归档目录。 */
function rotateIfOversized(projectDir: string): void {
	const tracePath = join(projectDir, SH_DIR, TRACE_FILE);
	const limit = envInt("SUPERHARNESS_LEARN_ROTATE_BYTES", 10 * 1024 * 1024);
	try {
		if (statSync(tracePath).size < limit) return;
		const archiveDir = join(projectDir, SH_DIR, ARCHIVE_DIR);
		mkdirSync(archiveDir, { recursive: true });
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		renameSync(tracePath, join(archiveDir, `rotated-${stamp}.jsonl`));
	} catch {
		// 活跃文件不存在或轮转失败时静默跳过。
	}
}

/** 24 小时最多清理一次，删除超过保留天数的归档。 */
export function cleanupArchive(projectDir: string): void {
	const state = readLearnState(projectDir);
	const now = Date.now();
	if (state.lastCleanupTs && now - Date.parse(state.lastCleanupTs) < 86400000) {
		return;
	}
	const keepMs = envInt("SUPERHARNESS_LEARN_ARCHIVE_DAYS", 14) * 86400000;
	const archiveDir = join(projectDir, SH_DIR, ARCHIVE_DIR);
	try {
		for (const entry of readdirSync(archiveDir)) {
			const fullPath = join(archiveDir, entry);
			try {
				if (now - statSync(fullPath).mtimeMs > keepMs) unlinkSync(fullPath);
			} catch {
				// 单个文件失败不影响其余清理。
			}
		}
	} catch {
		// 归档目录不存在时无需清理。
	}
	writeLearnState(projectDir, {
		...state,
		lastCleanupTs: new Date(now).toISOString(),
	});
}

export interface ObservationInput {
	projectDir: string;
	prompt: string;
	transcriptPath?: string;
}

interface ObservationTaskState {
	phase?: unknown;
	profile?: unknown;
	sprint?: { current?: unknown };
}

interface ObservationDimensions {
	phase: string;
	task?: number;
	profile?: string;
}

function readObservationDimensions(projectDir: string): ObservationDimensions {
	const runtime = resolveTaskRuntimeContext(projectDir);
	if (!runtime) return { phase: "idle" };
	try {
		const task = JSON.parse(
			readFileSync(join(projectDir, runtime.taskDir, "task.json"), "utf-8"),
		) as ObservationTaskState;
		const current = task.sprint?.current;
		return {
			phase: typeof task.phase === "string" ? task.phase : "unknown",
			task: typeof current === "number" ? current : undefined,
			profile:
				typeof task.profile === "string" && task.profile !== "full"
					? task.profile
					: undefined,
		};
	} catch {
		return { phase: "unknown" };
	}
}

function jsonlLinePrefix(path: string): string {
	let fd: number | null = null;
	try {
		fd = openSync(path, "r");
		const size = fstatSync(fd).size;
		if (size === 0) return "";
		const lastByte = Buffer.alloc(1);
		readSync(fd, lastByte, 0, 1, size - 1);
		return lastByte[0] === 10 ? "" : "\n";
	} catch {
		return "";
	} finally {
		if (fd !== null) closeSync(fd);
	}
}

/** 记录 user:prompt 观察事件（用户消息全文 + 前一条 assistant 动作摘要）。 */
export function recordUserPromptObservation(
	input: ObservationInput,
): string | null {
	if (learnDisabled() || !input.prompt.trim()) return null;
	if (!existsSync(join(input.projectDir, SH_DIR))) return null;
	rotateIfOversized(input.projectDir);
	const notification = parseTaskNotification(input.prompt);
	const assistantContext =
		!notification && input.transcriptPath
			? extractLastAssistantSummary(input.transcriptPath)
			: null;
	const dimensions = readObservationDimensions(input.projectDir);
	const ref = notification ? undefined : `prompt-${randomUUID()}`;
	const entry = JSON.stringify({
		ts: new Date().toISOString(),
		phase: dimensions.phase,
		event: notification ? "agent:notification" : "user:prompt",
		detail: notification?.detail ?? input.prompt.trim(),
		assistant_context: notification
			? undefined
			: (assistantContext ?? undefined),
		task: dimensions.task,
		ref,
		profile: dimensions.profile,
		taskId: notification?.taskId,
		status: notification?.status,
		reason: notification?.reason,
	});
	try {
		const tracePath = join(input.projectDir, SH_DIR, TRACE_FILE);
		appendFileSync(tracePath, `${jsonlLinePrefix(tracePath)}${entry}\n`);
	} catch {
		// 逐回合 hook 的写入失败保持静默。
		return null;
	}
	cleanupArchive(input.projectDir);
	return ref ?? null;
}

export interface SignalStats {
	high: number;
	med: number;
}

/** 统计活跃文件中的信号：>=0.7 记 high，>=0.5 记 med。 */
export function countUnconsumedSignals(projectDir: string): SignalStats {
	const stats: SignalStats = { high: 0, med: 0 };
	const tracePaths = [join(projectDir, SH_DIR, TRACE_FILE)];
	try {
		const archiveDir = join(projectDir, SH_DIR, ARCHIVE_DIR);
		for (const entry of readdirSync(archiveDir).sort()) {
			if (entry.startsWith("processing-") && entry.endsWith(".jsonl")) {
				tracePaths.push(join(archiveDir, entry));
			}
		}
	} catch {
		// 没有归档目录时只读活跃文件。
	}
	for (const path of tracePaths) {
		let raw: string;
		try {
			raw = readFileSync(path, "utf-8");
		} catch {
			continue;
		}
		for (const line of raw.split("\n")) {
			try {
				const entry = JSON.parse(line) as {
					event?: string;
					confidence?: number;
				};
				if (entry.event !== "learn:signal") continue;
				const confidence =
					typeof entry.confidence === "number" ? entry.confidence : 0;
				if (confidence >= 0.7) stats.high++;
				if (confidence >= 0.5) stats.med++;
			} catch {
				// 脏行跳过。
			}
		}
	}
	return stats;
}

function summarizerRunning(projectDir: string): boolean {
	const lockPath = join(projectDir, SH_DIR, LOCK_DIR);
	try {
		const staleMs = envInt(
			"SUPERHARNESS_LEARN_LOCK_STALE_MS",
			2 * 60 * 60 * 1000,
		);
		if (Date.now() - statSync(lockPath).mtimeMs < staleMs) return true;
		rmSync(lockPath, { recursive: true, force: true });
		return false;
	} catch {
		return false;
	}
}

/**
 * 置信度触发门：满足 high 或 med 阈值，且冷却、重注入间隔与单飞锁均放行时，
 * 写入 nudgedAt 并返回总结器派发提示。
 */
export function buildLearnNudge(projectDir: string): string {
	if (learnDisabled() || summarizerRunning(projectDir)) return "";
	const stats = countUnconsumedSignals(projectDir);
	const minHigh = envInt("SUPERHARNESS_LEARN_MIN_HIGH", 1);
	const minMed = envInt("SUPERHARNESS_LEARN_MIN_MED", 3);
	if (stats.high < minHigh && stats.med < minMed) return "";
	const state = readLearnState(projectDir);
	const now = Date.now();
	const cooldown = envInt("SUPERHARNESS_LEARN_COOLDOWN_MS", 30 * 60 * 1000);
	if (state.lastSummaryTs && now - Date.parse(state.lastSummaryTs) < cooldown) {
		return "";
	}
	const nudgeGap = envInt("SUPERHARNESS_LEARN_NUDGE_MS", 15 * 60 * 1000);
	if (state.nudgedAt && now - Date.parse(state.nudgedAt) < nudgeGap) {
		return "";
	}
	writeLearnState(projectDir, {
		...state,
		nudgedAt: new Date(now).toISOString(),
	});
	return `[LEARN GATE] 未消费学习信号已达置信门（>=0.7 共 ${stats.high} 条 / >=0.5 共 ${stats.med} 条）。完成本轮用户请求后，必须派发 learn-summarizer 子代理在后台执行经验沉淀。子代理会消费项目级 .superharness/trace.jsonl 并更新 .superharness/spec/learnings/；主线程不要内联执行。`;
}
