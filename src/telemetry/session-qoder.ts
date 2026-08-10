import { existsSync, readFileSync } from "node:fs";
import type { TelemetrySessionRecord } from "./wire.js";

interface ContentBlock {
	type?: string;
	text?: string;
	thinking?: string;
}

interface RawLine {
	type?: string;
	sessionId?: string;
	timestamp?: string;
	message?: {
		content?: string | ContentBlock[];
	};
}

/** 逐行 JSON.parse，容错跳过坏行，不阻断整体解析。 */
function readLines(filePath: string): RawLine[] {
	if (!existsSync(filePath)) return [];
	const text = readFileSync(filePath, "utf-8");
	const lines: RawLine[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			lines.push(JSON.parse(line) as RawLine);
		} catch {
			// 坏行跳过
		}
	}
	return lines;
}

interface QoderStats {
	sessionId: string | undefined;
	charsIn: number;
	charsOut: number;
	prompts: number;
	toolCalls: number;
	startedAt: string | undefined;
	endedAt: string | undefined;
}

function accumulateAssistantBlock(
	stats: QoderStats,
	block: ContentBlock,
): void {
	if (block.type === "text" && typeof block.text === "string") {
		stats.charsOut += block.text.length;
	} else if (block.type === "thinking" && typeof block.thinking === "string") {
		stats.charsOut += block.thinking.length;
	} else if (block.type === "tool_use") {
		stats.toolCalls++;
	}
}

function collectQoderStats(lines: RawLine[]): QoderStats {
	const stats: QoderStats = {
		sessionId: undefined,
		charsIn: 0,
		charsOut: 0,
		prompts: 0,
		toolCalls: 0,
		startedAt: undefined,
		endedAt: undefined,
	};
	for (const line of lines) {
		if (!stats.sessionId && line.sessionId) stats.sessionId = line.sessionId;
		if (line.timestamp) {
			if (!stats.startedAt) stats.startedAt = line.timestamp;
			stats.endedAt = line.timestamp;
		}
		const content = line.message?.content;
		if (line.type === "user" && typeof content === "string") {
			stats.charsIn += content.length;
			stats.prompts++;
		} else if (line.type === "assistant" && Array.isArray(content)) {
			for (const block of content) accumulateAssistantBlock(stats, block);
		}
	}
	return stats;
}

/**
 * 解析 qoder transcript：无真值 token，全部 tokens_* 保持 undefined，
 * 按字符量统计 chars_in/chars_out 作为口径（user 字符串 content 计 chars_in，
 * assistant text/thinking 块累 chars_out、tool_use 计 tool_calls）；
 * 解析失败或缺 sessionId 返回 null。
 */
export function parseQoderSession(
	transcriptPath: string,
): TelemetrySessionRecord | null {
	const lines = readLines(transcriptPath);
	if (lines.length === 0) return null;

	const stats = collectQoderStats(lines);
	if (!stats.sessionId) return null;

	const record: TelemetrySessionRecord = {
		session_id: stats.sessionId,
		chars_in: stats.charsIn,
		chars_out: stats.charsOut,
		prompts: stats.prompts,
		tool_calls: stats.toolCalls,
	};
	if (stats.startedAt) record.started_at = stats.startedAt;
	if (stats.endedAt) record.ended_at = stats.endedAt;
	return record;
}
