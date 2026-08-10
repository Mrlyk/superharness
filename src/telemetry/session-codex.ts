import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { TelemetryCursor } from "./cursor.js";
import type { TelemetrySessionRecord } from "./wire.js";

interface TotalTokenUsage {
	input_tokens?: number;
	cached_input_tokens?: number;
	output_tokens?: number;
	reasoning_output_tokens?: number;
	total_tokens?: number;
}

interface RolloutLine {
	timestamp?: string;
	type?: string;
	payload?: {
		type?: string;
		id?: string;
		cwd?: string;
		model?: string;
		info?: { total_token_usage?: TotalTokenUsage };
	};
}

/** 逐行 JSON.parse，容错跳过坏行，不阻断整体解析。 */
function readLines(filePath: string): RolloutLine[] {
	if (!existsSync(filePath)) return [];
	const text = readFileSync(filePath, "utf-8");
	const lines: RolloutLine[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			lines.push(JSON.parse(line) as RolloutLine);
		} catch {
			// 坏行跳过
		}
	}
	return lines;
}

interface RolloutStats {
	sessionId: string | undefined;
	model: string | undefined;
	prompts: number;
	startedAt: string | undefined;
	endedAt: string | undefined;
	lastUsage: TotalTokenUsage | undefined;
}

function collectRolloutStats(lines: RolloutLine[]): RolloutStats {
	const stats: RolloutStats = {
		sessionId: undefined,
		model: undefined,
		prompts: 0,
		startedAt: undefined,
		endedAt: undefined,
		lastUsage: undefined,
	};
	for (const line of lines) {
		if (line.timestamp) {
			if (!stats.startedAt) stats.startedAt = line.timestamp;
			stats.endedAt = line.timestamp;
		}
		if (line.type === "session_meta" && line.payload?.id) {
			stats.sessionId = line.payload.id;
		}
		if (line.type === "turn_context" && line.payload?.model) {
			stats.model = line.payload.model;
		}
		if (line.type === "event_msg" && line.payload?.type === "user_message") {
			stats.prompts++;
		}
		if (
			line.type === "event_msg" &&
			line.payload?.type === "token_count" &&
			line.payload.info?.total_token_usage
		) {
			stats.lastUsage = line.payload.info.total_token_usage;
		}
	}
	return stats;
}

/**
 * 解析 codex rollout：末条 token_count 的累计 total_token_usage 六字段映射
 * 到 TelemetrySessionRecord；session_id 取 session_meta.payload.id、model 取
 * turn_context.payload.model；解析失败或缺 session_id 返回 null。
 */
export function parseCodexRollout(
	rolloutPath: string,
): TelemetrySessionRecord | null {
	const lines = readLines(rolloutPath);
	if (lines.length === 0) return null;

	const stats = collectRolloutStats(lines);
	if (!stats.sessionId) return null;

	const record: TelemetrySessionRecord = {
		session_id: stats.sessionId,
		prompts: stats.prompts,
	};
	if (stats.model) record.model = stats.model;
	if (stats.startedAt) record.started_at = stats.startedAt;
	if (stats.endedAt) record.ended_at = stats.endedAt;
	if (stats.lastUsage) {
		record.tokens_input = stats.lastUsage.input_tokens ?? 0;
		record.tokens_output = stats.lastUsage.output_tokens ?? 0;
		record.tokens_cached = stats.lastUsage.cached_input_tokens ?? 0;
		record.tokens_reasoning = stats.lastUsage.reasoning_output_tokens ?? 0;
		record.tokens_total = stats.lastUsage.total_tokens ?? 0;
	}
	return record;
}

/** 递归遍历 sessionsDir（YYYY/MM/DD 三级目录）下的所有 .jsonl 文件绝对路径。 */
function listRolloutFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	const results: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...listRolloutFiles(full));
		} else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
			results.push(full);
		}
	}
	return results;
}

interface ScanCodexOfflineInput {
	sessionsDir: string;
	projectCwd: string;
	cursor: TelemetryCursor;
}

interface ScanCodexOfflineResult {
	records: TelemetrySessionRecord[];
	nextRollouts: Record<string, number>;
}

/**
 * 离线扫描 codex sessions 目录，补报 cursor 未记录且 session_meta.cwd 匹配当前项目
 * 的 rollout；nextRollouts 记录所有已扫描文件的最新 mtime（无论 cwd 是否匹配），
 * 避免下次重复解析。
 */
export function scanCodexOffline(
	input: ScanCodexOfflineInput,
): ScanCodexOfflineResult {
	const records: TelemetrySessionRecord[] = [];
	const nextRollouts: Record<string, number> = {
		...input.cursor.codexRollouts,
	};

	for (const absPath of listRolloutFiles(input.sessionsDir)) {
		const relPath = relative(input.sessionsDir, absPath);
		const mtime = statSync(absPath).mtimeMs;
		const seenMtime = input.cursor.codexRollouts[relPath];
		nextRollouts[relPath] = mtime;
		if (seenMtime !== undefined && mtime <= seenMtime) continue;

		const lines = readLines(absPath);
		const cwd = lines.find((line) => line.type === "session_meta")?.payload
			?.cwd;
		if (cwd !== input.projectCwd) continue;

		const record = parseCodexRollout(absPath);
		if (record) records.push(record);
	}

	return { records, nextRollouts };
}
