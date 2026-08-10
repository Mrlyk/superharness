import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TelemetrySessionRecord } from "./wire.js";

interface UsageBlock {
	input_tokens?: number;
	cache_creation_input_tokens?: number;
	cache_read_input_tokens?: number;
	output_tokens?: number;
}

interface ContentBlock {
	type?: string;
}

interface RawLine {
	type?: string;
	sessionId?: string;
	timestamp?: string;
	isMeta?: boolean;
	message?: {
		model?: string;
		content?: string | ContentBlock[];
		usage?: UsageBlock;
	};
}

interface UsageTotals {
	tokensInput: number;
	tokensOutput: number;
	tokensCached: number;
}

/**
 * usage 求和口径锁定：tokens_input = Σ(input_tokens + cache_creation_input_tokens)，
 * tokens_cached = Σ cache_read_input_tokens，tokens_output = Σ output_tokens。
 */
function addUsage(totals: UsageTotals, usage: UsageBlock | undefined): void {
	if (!usage) return;
	totals.tokensInput +=
		(usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
	totals.tokensCached += usage.cache_read_input_tokens ?? 0;
	totals.tokensOutput += usage.output_tokens ?? 0;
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

function findSubagentFiles(transcriptPath: string): string[] {
	const dir = join(dirname(transcriptPath), "subagents");
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name.endsWith(".jsonl"))
		.map((name) => join(dir, name));
}

function isRealUserPrompt(line: RawLine): boolean {
	if (line.isMeta) return false;
	const content = line.message?.content;
	if (typeof content === "string") return true;
	if (Array.isArray(content)) {
		return !content.every((block) => block.type === "tool_result");
	}
	return false;
}

interface MainlineStats {
	sessionId: string | undefined;
	model: string | undefined;
	prompts: number;
	toolCalls: number;
	startedAt: string | undefined;
	endedAt: string | undefined;
}

function collectMainline(lines: RawLine[], totals: UsageTotals): MainlineStats {
	const stats: MainlineStats = {
		sessionId: undefined,
		model: undefined,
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
		if (line.type === "assistant" && line.message) {
			addUsage(totals, line.message.usage);
			if (line.message.model) stats.model = line.message.model;
			const content = line.message.content;
			if (Array.isArray(content)) {
				for (const block of content) {
					if (block.type === "tool_use") stats.toolCalls++;
				}
			}
		} else if (line.type === "user" && isRealUserPrompt(line)) {
			stats.prompts++;
		}
	}
	return stats;
}

/**
 * 解析 Claude Code transcript：主线 usage 逐条求和，同目录 subagents/agent-*.jsonl
 * 的 usage 并入 token（prompts/tool_calls 仅统计主线）；解析失败或无 sessionId 返回 null。
 */
export function parseClaudeSession(
	transcriptPath: string,
): TelemetrySessionRecord | null {
	const mainLines = readLines(transcriptPath);
	if (mainLines.length === 0) return null;

	const totals: UsageTotals = {
		tokensInput: 0,
		tokensOutput: 0,
		tokensCached: 0,
	};
	const stats = collectMainline(mainLines, totals);
	if (!stats.sessionId) return null;

	for (const subFile of findSubagentFiles(transcriptPath)) {
		for (const line of readLines(subFile)) {
			if (line.type === "assistant" && line.message) {
				addUsage(totals, line.message.usage);
			}
		}
	}

	const tokensTotal =
		totals.tokensInput + totals.tokensOutput + totals.tokensCached;
	const record: TelemetrySessionRecord = {
		session_id: stats.sessionId,
		tokens_input: totals.tokensInput,
		tokens_output: totals.tokensOutput,
		tokens_cached: totals.tokensCached,
		tokens_total: tokensTotal,
		prompts: stats.prompts,
		tool_calls: stats.toolCalls,
	};
	if (stats.model) record.model = stats.model;
	if (stats.startedAt) record.started_at = stats.startedAt;
	if (stats.endedAt) record.ended_at = stats.endedAt;
	return record;
}
