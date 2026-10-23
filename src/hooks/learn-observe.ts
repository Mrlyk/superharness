import { randomUUID } from "node:crypto";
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
	statSync,
} from "node:fs";
import { join } from "node:path";
import { parseTaskNotification } from "../utils/task-notification.js";

const LEARN_EXCLUDED_PLATFORM_DIRS = [".cursor/"];
const SH_DIR = ".superharness";
const TRACE_FILE = "trace.jsonl";
const ARCHIVE_DIR = "trace.archive";
const STATE_FILE = "learn-state.json";
const LOCK_DIR = "learn-summarizer.lock";
const NUDGE_CLAIMS_DIR = "learn-nudge-claims";

function envInt(name: string, fallback: number): number {
	const value = Number.parseInt(process.env[name] ?? "", 10);
	return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function learnDisabled(): boolean {
	if (process.env.SUPERHARNESS_NO_LEARN === "1") return true;
	const scriptPath = process.argv[1] || "";
	return LEARN_EXCLUDED_PLATFORM_DIRS.some((dir) => scriptPath.includes(dir));
}

interface LearnState {
	lastSummaryTs?: string;
	nudgedAt?: string;
}

function readLearnState(projectDir: string): LearnState {
	try {
		return JSON.parse(
			readFileSync(join(projectDir, SH_DIR, STATE_FILE), "utf-8"),
		) as LearnState;
	} catch {
		return {};
	}
}

function claimNudgeMarker(
	projectDir: string,
	now: number,
	gap: number,
): boolean {
	const claimsDir = join(projectDir, SH_DIR, ARCHIVE_DIR, NUDGE_CLAIMS_DIR);
	try {
		mkdirSync(claimsDir, { recursive: true });
	} catch {
		return false;
	}
	const bucket = Math.floor(now / gap);
	for (const candidate of [bucket, bucket - 1]) {
		try {
			if (now - statSync(join(claimsDir, String(candidate))).mtimeMs < gap) {
				return false;
			}
		} catch {
			// 缺失的时间桶不阻止当前 bucket 竞争。
		}
	}
	try {
		mkdirSync(join(claimsDir, String(bucket)));
		return true;
	} catch {
		return false;
	}
}

function rotateIfOversized(projectDir: string): void {
	const tracePath = join(projectDir, ".superharness", "trace.jsonl");
	const limit = envInt("SUPERHARNESS_LEARN_ROTATE_BYTES", 10 * 1024 * 1024);
	try {
		if (statSync(tracePath).size < limit) return;
		const archiveDir = join(projectDir, ".superharness", "trace.archive");
		mkdirSync(archiveDir, { recursive: true });
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		renameSync(
			tracePath,
			join(archiveDir, `processing-rotated-${stamp}.jsonl`),
		);
	} catch {
		// A missing or unreadable trace has nothing to rotate.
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

export interface ObservationInput {
	projectDir: string;
	prompt: string;
	transcriptPath?: string;
}

export function recordUserPromptObservation(
	input: ObservationInput,
): string | null {
	if (
		learnDisabled() ||
		!input.prompt.trim() ||
		!existsSync(join(input.projectDir, ".superharness"))
	) {
		return null;
	}
	rotateIfOversized(input.projectDir);
	const notification = parseTaskNotification(input.prompt);
	const ref = notification ? undefined : `prompt-${randomUUID()}`;
	const entry = JSON.stringify({
		ts: new Date().toISOString(),
		event: notification ? "agent:notification" : "user:prompt",
		ref,
		taskId: notification?.taskId,
		status: notification?.status,
		reason: notification?.reason,
		detail: notification?.detail,
	});
	try {
		const tracePath = join(input.projectDir, ".superharness", "trace.jsonl");
		appendFileSync(tracePath, `${jsonlLinePrefix(tracePath)}${entry}\n`);
		return ref ?? null;
	} catch {
		return null;
	}
}

interface SignalStats {
	high: number;
	med: number;
}

function countSignalsInFile(path: string, stats: SignalStats): void {
	let raw: string;
	try {
		raw = readFileSync(path, "utf-8");
	} catch {
		return;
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
			// 损坏或截断的 JSONL 行不影响其余信号统计。
		}
	}
}

/** 统计活跃 trace 与失败后待恢复快照中的未消费学习信号。 */
function countUnconsumedSignals(projectDir: string): SignalStats {
	const stats: SignalStats = { high: 0, med: 0 };
	countSignalsInFile(join(projectDir, SH_DIR, TRACE_FILE), stats);
	try {
		const archiveDir = join(projectDir, SH_DIR, ARCHIVE_DIR);
		for (const entry of readdirSync(archiveDir).sort()) {
			if (
				(entry.startsWith("processing-") || entry.startsWith("rotated-")) &&
				entry.endsWith(".jsonl")
			) {
				countSignalsInFile(join(archiveDir, entry), stats);
			}
		}
	} catch {
		// 没有归档目录时只统计活跃 trace。
	}
	return stats;
}

type SummarizerStatus = "idle" | "running" | "stale";

function summarizerStatus(projectDir: string): SummarizerStatus {
	const lockPath = join(projectDir, SH_DIR, LOCK_DIR);
	try {
		const staleMs = envInt(
			"SUPERHARNESS_LEARN_LOCK_STALE_MS",
			2 * 60 * 60 * 1000,
		);
		let mtime = statSync(lockPath).mtimeMs;
		try {
			mtime = statSync(join(lockPath, "heartbeat")).mtimeMs;
		} catch {
			// 兼容没有 heartbeat 的既有 summarizer 锁。
		}
		return Date.now() - mtime < staleMs ? "running" : "stale";
	} catch {
		return "idle";
	}
}

/** 满足置信门且未处于冷却或单飞状态时，生成后台总结器派发提示。 */
export function buildLearnNudge(projectDir: string): string {
	if (learnDisabled()) return "";
	const stats = countUnconsumedSignals(projectDir);
	const minHigh = envInt("SUPERHARNESS_LEARN_MIN_HIGH", 1);
	const minMed = envInt("SUPERHARNESS_LEARN_MIN_MED", 3);
	if (stats.high < minHigh && stats.med < minMed) return "";

	const status = summarizerStatus(projectDir);
	if (status === "running") return "";
	if (status === "stale") {
		return "[LEARN LOCK STALE] learn-summarizer 锁已超过租约时间。自动路径不会删除可能仍由后台任务持有的锁；请先确认没有 summarizer 在运行，再显式处理 .superharness/learn-summarizer.lock。未消费信号仍保留在 trace 中。";
	}

	const state = readLearnState(projectDir);
	const now = Date.now();
	const cooldown = envInt("SUPERHARNESS_LEARN_COOLDOWN_MS", 30 * 60 * 1000);
	if (state.lastSummaryTs && now - Date.parse(state.lastSummaryTs) < cooldown) {
		return "";
	}
	const nudgeGap = envInt("SUPERHARNESS_LEARN_NUDGE_MS", 15 * 60 * 1000);
	if (state.nudgedAt && now - Date.parse(state.nudgedAt) < nudgeGap) return "";
	if (!claimNudgeMarker(projectDir, now, nudgeGap)) return "";

	return `[LEARN GATE] 未消费学习信号已达置信门（>=0.7 共 ${stats.high} 条 / >=0.5 共 ${stats.med} 条）。完成本轮用户请求后，必须派发 learn-summarizer 子代理在后台执行经验沉淀。子代理会消费项目级 .superharness/trace.jsonl 并更新 .superharness/spec/learnings/；主线程不要内联执行。`;
}
