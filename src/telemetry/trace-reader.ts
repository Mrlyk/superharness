import {
	closeSync,
	existsSync,
	fstatSync,
	openSync,
	readSync,
	readdirSync,
} from "node:fs";
import { join, relative } from "node:path";
import { parseTaskNotification } from "../utils/task-notification.js";
import type { TelemetryCursor } from "./cursor.js";
import type { TelemetryEventRecord } from "./wire.js";
import { eventUuid } from "./wire.js";

// 结构化字段白名单：进 detail_meta，不含用户输入/需求正文/代码原文。
const DETAIL_META_WHITELIST = [
	"verdict",
	"status",
	"provider",
	"from",
	"to",
	"target",
	"reason",
	"decision",
	"choice",
	"profile",
	"durationMs",
	"signal_type",
	"confidence",
] as const;

interface RawTraceLine {
	ts?: string;
	phase?: string;
	event?: string;
	detail?: string;
	task?: number;
	round?: number;
	ref?: string;
	[key: string]: unknown;
}

/**
 * 读取单个 trace 文件从 offset 起的新增完整行，返回解析出的事件与下一 offset（字节）。
 * 末尾无换行符的半行不消费，offset 停在该半行行首，等待下次追加完整后再读。
 */
function readNewLines(
	filePath: string,
	offset: number,
): { lines: string[]; nextOffset: number } {
	const fd = openSync(filePath, "r");
	try {
		const stat = fstatSync(fd);
		const size = stat.size;
		// 文件被截断/重建（size 小于 cursor offset）时从头重读，避免行永久丢失；
		// 重读产生的重复行由 event_uuid 幂等吸收。
		const effectiveOffset = size < offset ? 0 : offset;
		if (size <= effectiveOffset) {
			return { lines: [], nextOffset: effectiveOffset };
		}
		const buf = Buffer.alloc(size - effectiveOffset);
		readSync(fd, buf, 0, buf.length, effectiveOffset);
		const text = buf.toString("utf-8");
		const lastNewline = text.lastIndexOf("\n");
		if (lastNewline === -1) return { lines: [], nextOffset: effectiveOffset };
		const complete = text.slice(0, lastNewline + 1);
		const lines = complete.split("\n").filter((line) => line.length > 0);
		return {
			lines,
			nextOffset: effectiveOffset + Buffer.byteLength(complete, "utf-8"),
		};
	} finally {
		closeSync(fd);
	}
}

function buildDetailMeta(
	raw: RawTraceLine,
): Record<string, unknown> | undefined {
	const meta: Record<string, unknown> = {};
	for (const key of DETAIL_META_WHITELIST) {
		if (raw[key] !== undefined) meta[key] = raw[key];
	}
	const event = raw.event ?? "";
	if (
		(event.startsWith("error:") || event.startsWith("cli:")) &&
		typeof raw.detail === "string"
	) {
		meta.message = raw.detail;
	}
	return Object.keys(meta).length > 0 ? meta : undefined;
}

function parseLine(
	line: string,
	project: string,
	tracePath: string,
	taskId: string | undefined,
): TelemetryEventRecord | null {
	let raw: RawTraceLine;
	try {
		raw = JSON.parse(line) as RawTraceLine;
	} catch {
		return null;
	}
	if (!raw.event || !raw.ts) return null;
	const notification =
		raw.event === "user:prompt" && typeof raw.detail === "string"
			? parseTaskNotification(raw.detail)
			: null;
	const normalized = notification
		? {
				...raw,
				event: "agent:notification",
				status: notification.status,
				reason: notification.reason,
			}
		: raw;

	const record: TelemetryEventRecord = {
		event_uuid: eventUuid({ project, tracePath, line }),
		ts: raw.ts,
		event: normalized.event as string,
	};
	if (taskId) record.task_id = taskId;
	if (raw.phase) record.phase = raw.phase;
	if (typeof raw.task === "number") record.task_item = raw.task;
	if (typeof raw.round === "number") record.round = raw.round;
	if (typeof raw.ref === "string") record.ref = raw.ref;
	const detailMeta = buildDetailMeta(normalized);
	if (detailMeta) record.detail_meta = detailMeta;
	return record;
}

interface TraceFile {
	relPath: string;
	absPath: string;
	taskId?: string;
}

function listTraceFiles(shDir: string): TraceFile[] {
	const files: TraceFile[] = [];
	const projectTrace = join(shDir, "trace.jsonl");
	if (existsSync(projectTrace)) {
		files.push({ relPath: "trace.jsonl", absPath: projectTrace });
	}
	const tasksDir = join(shDir, "tasks");
	if (existsSync(tasksDir)) {
		for (const entry of readdirSync(tasksDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const taskTrace = join(tasksDir, entry.name, "trace.jsonl");
			if (!existsSync(taskTrace)) continue;
			files.push({
				relPath: relative(shDir, taskTrace),
				absPath: taskTrace,
				taskId: entry.name,
			});
		}
	}
	return files;
}

/**
 * 增量读取项目 trace.jsonl 与各任务 trace.jsonl，仅返回 cursor 之后的新增完整行，
 * 并将结构化字段脱敏映射为 TelemetryEventRecord（脱敏红线见 DETAIL_META_WHITELIST）。
 */
export function readTraceIncrement(
	input: { projectDir: string; projectName: string },
	cursor: TelemetryCursor,
): { events: TelemetryEventRecord[]; nextTraces: Record<string, number> } {
	const shDir = join(input.projectDir, ".superharness");
	const events: TelemetryEventRecord[] = [];
	const nextTraces: Record<string, number> = { ...cursor.traces };

	for (const file of listTraceFiles(shDir)) {
		const offset = cursor.traces[file.relPath] ?? 0;
		const { lines, nextOffset } = readNewLines(file.absPath, offset);
		for (const line of lines) {
			const record = parseLine(
				line,
				input.projectName,
				file.relPath,
				file.taskId,
			);
			if (record) events.push(record);
		}
		nextTraces[file.relPath] = nextOffset;
	}

	return { events, nextTraces };
}

/** 读取单个任务的全量脱敏 trace，供 completion 同步只采集该任务事件。 */
export function readTaskTraceRecords(input: {
	projectDir: string;
	projectName: string;
	taskId: string;
	additionalLines?: string[];
}): TelemetryEventRecord[] {
	const relPath = join("tasks", input.taskId, "trace.jsonl");
	const tracePath = join(input.projectDir, ".superharness", relPath);
	const lines = [...(input.additionalLines ?? [])];
	if (existsSync(tracePath)) {
		lines.unshift(...readNewLines(tracePath, 0).lines);
	}

	return lines.flatMap((line) => {
		const record = parseLine(line, input.projectName, relPath, input.taskId);
		return record ? [record] : [];
	});
}
