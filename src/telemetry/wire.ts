import { createHash } from "node:crypto";
import type { TelemetryConfig } from "./config.js";

export interface TelemetryReporter {
	user_id: string;
	user_name?: string;
	org?: string;
	project: string;
	repo?: string;
	branch?: string;
	platform: string;
	sh_version?: string;
}

export interface TelemetryEventRecord {
	event_uuid: string;
	ts: string;
	session_id?: string;
	task_id?: string;
	phase?: string;
	event: string;
	task_item?: number;
	round?: number;
	ref?: string;
	detail_meta?: Record<string, unknown>;
}

export interface TelemetrySessionRecord {
	session_id: string;
	model?: string;
	task_id?: string;
	started_at?: string;
	ended_at?: string;
	tokens_input?: number;
	tokens_output?: number;
	tokens_cached?: number;
	tokens_reasoning?: number;
	tokens_total?: number;
	chars_in?: number;
	chars_out?: number;
	prompts?: number;
	tool_calls?: number;
}

export interface TelemetryRequirementRecord {
	task_id: string;
	title?: string;
	profile?: string;
	status: string;
	external_issue_id?: string;
	mr_url?: string;
	started_at?: string;
	finished_at?: string;
	wall_minutes?: number;
	active_minutes?: number;
	phase_minutes?: Record<string, number>;
	task_items?: number;
	task_items_done?: number;
	commits?: number;
	insertions?: number;
	deletions?: number;
	files_changed?: number;
	rework?: number;
	clarifications?: number;
	review_rounds?: number;
	review_fail_count?: number;
	qa_issues?: number;
	first_pass?: boolean;
	e2e_outcome?: string;
	coverage_total?: number;
	coverage_incremental?: number;
	tokens_input?: number;
	tokens_output?: number;
	tokens_cached?: number;
	tokens_total?: number;
	chars_in?: number;
	chars_out?: number;
	metrics_json?: Record<string, unknown>;
}

export interface IngestEnvelope {
	reporter: TelemetryReporter;
	events: TelemetryEventRecord[];
	sessions: TelemetrySessionRecord[];
	requirements: TelemetryRequirementRecord[];
}

// UUID v5 风格命名空间（本项目私有，无需与标准 DNS/URL 命名空间对齐，
// 只需保证同输入恒定产出同 uuid 即可满足重传幂等语义）。
const NAMESPACE = "superharness-telemetry-v1";

/**
 * 确定性事件 uuid：同一 project + tracePath + line 恒定生成相同值，
 * 用于 trace 行重传时让服务端按 event_uuid 冲突忽略实现幂等。
 */
export function eventUuid(input: {
	project: string;
	tracePath: string;
	line: string;
}): string {
	const lineHash = createHash("sha256").update(input.line).digest("hex");
	const name = `${input.project}\n${input.tracePath}\n${lineHash}`;
	const hash = createHash("sha1").update(`${NAMESPACE}${name}`).digest();
	const bytes = hash.subarray(0, 16);
	bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
	bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
	const hex = bytes.toString("hex");
	return [
		hex.slice(0, 8),
		hex.slice(8, 12),
		hex.slice(12, 16),
		hex.slice(16, 20),
		hex.slice(20, 32),
	].join("-");
}

const BATCH_SIZE = 500;
const FETCH_TIMEOUT_MS = 10_000;

function chunk<T>(items: T[], size: number): T[][] {
	if (items.length === 0) return [items];
	const batches: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		batches.push(items.slice(i, i + size));
	}
	return batches;
}

/** endpoint 语义为 API base（…/api/v1/telemetry），ingest 路由在其下的 /ingest。 */
function ingestUrl(endpoint: string): string {
	return `${endpoint.replace(/\/+$/, "")}/ingest`;
}

async function postBatch(
	cfg: TelemetryConfig,
	body: IngestEnvelope,
): Promise<boolean> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		const res = await fetch(ingestUrl(cfg.endpoint), {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-SH-Key": cfg.apiKey,
			},
			body: JSON.stringify(body),
			signal: controller.signal,
		});
		return res.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * 分批上报 envelope：events 按 500/批分页发送（reporter/sessions/requirements 随首批附带，
 * 其余批次 sessions/requirements 为空数组，避免服务端重复 upsert）。
 * 全部批次 2xx 才返回 true；任一批失败即整体失败，调用方据此决定是否前移 cursor。
 */
export async function postIngest(
	cfg: TelemetryConfig,
	envelope: IngestEnvelope,
): Promise<boolean> {
	const eventBatches = chunk(envelope.events, BATCH_SIZE);
	for (let i = 0; i < eventBatches.length; i++) {
		const body: IngestEnvelope = {
			reporter: envelope.reporter,
			events: eventBatches[i] as TelemetryEventRecord[],
			sessions: i === 0 ? envelope.sessions : [],
			requirements: i === 0 ? envelope.requirements : [],
		};
		const ok = await postBatch(cfg, body);
		if (!ok) return false;
	}
	return true;
}
