import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { drainCompletionOutbox } from "./completion-sync.js";
import { completionVersion } from "./completion-version.js";
import type { TelemetryCoverageConfig } from "./config.js";
import { loadTelemetryConfig } from "./config.js";
import {
	acquireSyncLock,
	readCursor,
	releaseSyncLock,
	writeCursor,
} from "./cursor.js";
import type { TelemetryCursor } from "./cursor.js";
import { resolveReporter } from "./identity.js";
import { parseClaudeSession } from "./session-claude.js";
import { parseCodexRollout, scanCodexOffline } from "./session-codex.js";
import { parseQoderSession } from "./session-qoder.js";
import { collectRequirementSnapshot } from "./snapshot.js";
import { readTraceIncrement } from "./trace-reader.js";
import { eventUuid, postIngest } from "./wire.js";
import type {
	IngestEnvelope,
	TelemetryEventRecord,
	TelemetryRequirementRecord,
	TelemetrySessionRecord,
} from "./wire.js";

export interface SyncInput {
	projectDir: string;
	platform: string;
	session?: {
		sessionId?: string;
		transcriptPath?: string;
		extraUser?: unknown;
	};
}

export interface SyncOutcome {
	ok: boolean;
	reason?: string;
	accepted?: { events: number; sessions: number; requirements: number };
	warnings?: string[];
}

function telemetryDir(projectDir: string): string {
	return join(projectDir, ".superharness", "telemetry");
}

function pendingPath(projectDir: string): string {
	return join(telemetryDir(projectDir), "pending-events.jsonl");
}

function pendingSyncingPath(projectDir: string): string {
	return join(telemetryDir(projectDir), "pending-events.syncing.jsonl");
}

/**
 * 追加低频事件（cli:init / cli:update / error:*）到 pending 文件，
 * append 即返回、零网络零进程；下次 sync 捎带上报并清空（计划决策 3）。
 */
export function appendPendingEvent(
	projectDir: string,
	event: { event: string; detail?: string },
): void {
	const dir = telemetryDir(projectDir);
	mkdirSync(dir, { recursive: true });
	const line = JSON.stringify({
		ts: new Date().toISOString(),
		event: event.event,
		detail: event.detail,
	});
	appendFileSync(pendingPath(projectDir), `${line}\n`);
}

interface PendingRaw {
	ts?: string;
	event?: string;
	detail?: string;
}

/**
 * rename-then-read：先把 pending 主文件挪到 syncing 暂存名再读，
 * 读取与上报期间的并发 append 会重建主文件，clear 只删暂存文件，绝不丢事件。
 * 上次失败遗留的暂存内容与本次主文件内容合并（重传靠 event_uuid 幂等）。
 */
function stagePendingEvents(projectDir: string): string {
	const mainPath = pendingPath(projectDir);
	const stagedPath = pendingSyncingPath(projectDir);
	if (existsSync(mainPath)) {
		if (existsSync(stagedPath)) {
			appendFileSync(stagedPath, readFileSync(mainPath, "utf-8"));
			rmSync(mainPath, { force: true });
		} else {
			renameSync(mainPath, stagedPath);
		}
	}
	return stagedPath;
}

/** take 语义：内部先 stage（rename 主文件）再读，调用方对副作用可见。 */
function takePendingEvents(
	projectDir: string,
	project: string,
): TelemetryEventRecord[] {
	const path = stagePendingEvents(projectDir);
	if (!existsSync(path)) return [];
	const text = readFileSync(path, "utf-8");
	const events: TelemetryEventRecord[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		let raw: PendingRaw;
		try {
			raw = JSON.parse(line) as PendingRaw;
		} catch {
			continue;
		}
		if (!raw.event || !raw.ts) continue;
		const record: TelemetryEventRecord = {
			event_uuid: eventUuid({
				project,
				tracePath: "pending-events.jsonl",
				line,
			}),
			ts: raw.ts,
			event: raw.event,
		};
		if (raw.detail) record.detail_meta = { message: raw.detail };
		events.push(record);
	}
	return events;
}

function clearPendingEvents(projectDir: string): void {
	rmSync(pendingSyncingPath(projectDir), { force: true });
}

/** 项目当前 in-progress 任务目录名（best-effort，供 session→task 弱关联）。 */
function findInProgressTaskId(projectDir: string): string | undefined {
	const tasksDir = join(projectDir, ".superharness", "tasks");
	if (!existsSync(tasksDir)) return undefined;
	for (const entry of readdirSync(tasksDir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		try {
			const task = JSON.parse(
				readFileSync(join(tasksDir, entry.name, "task.json"), "utf-8"),
			) as { status?: string };
			if (task.status === "in_progress") return entry.name;
		} catch {
			// 解析失败视为该任务不参与关联
		}
	}
	return undefined;
}

interface SessionCollectResult {
	records: TelemetrySessionRecord[];
	nextRollouts: Record<string, number>;
}

/** 按平台分发会话解析：claude-code/qoder 解析传入 transcript；codex 额外兜底离线扫描。 */
function collectSession(
	input: SyncInput,
	cursor: TelemetryCursor,
): SessionCollectResult {
	const records: TelemetrySessionRecord[] = [];
	let nextRollouts = cursor.codexRollouts;

	if (input.platform === "claude-code" && input.session?.transcriptPath) {
		const record = parseClaudeSession(input.session.transcriptPath);
		if (record) records.push(record);
	} else if (input.platform === "codex") {
		if (input.session?.transcriptPath) {
			const record = parseCodexRollout(input.session.transcriptPath);
			if (record) records.push(record);
		}
		const offline = scanCodexOffline({
			sessionsDir: join(homedir(), ".codex", "sessions"),
			projectCwd: input.projectDir,
			cursor,
		});
		records.push(...offline.records);
		nextRollouts = offline.nextRollouts;
	} else if (input.platform === "qoder" && input.session?.transcriptPath) {
		const record = parseQoderSession(input.session.transcriptPath);
		if (record) records.push(record);
	}

	return { records, nextRollouts };
}

interface SnapshotTaskState {
	phase?: string;
	completed_at?: string;
}

interface SnapshotCollectResult {
	records: TelemetryRequirementRecord[];
	nextSnapshots: Record<string, string>;
}

function readCompletionVersion(taskDir: string): string | null {
	try {
		const task = JSON.parse(
			readFileSync(join(taskDir, "task.json"), "utf-8"),
		) as SnapshotTaskState;
		return completionVersion(task);
	} catch {
		return null;
	}
}

/**
 * 只比较任务完成版本。历史 mtime cursor 与当前完成版本不相等时重传一次，
 * 成功后立即升级，后续单独文件 mtime 变化不会重复上报。
 */
function collectSnapshots(
	projectDir: string,
	cursor: TelemetryCursor,
	coverage: TelemetryCoverageConfig | undefined,
): SnapshotCollectResult {
	const tasksDir = join(projectDir, ".superharness", "tasks");
	const records: TelemetryRequirementRecord[] = [];
	const nextSnapshots: Record<string, string> = { ...cursor.snapshots };
	if (!existsSync(tasksDir)) return { records, nextSnapshots };

	for (const entry of readdirSync(tasksDir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const taskDir = join(tasksDir, entry.name);
		const version = readCompletionVersion(taskDir);
		if (!version) continue;
		const stored = cursor.snapshots[entry.name];
		if (stored === version) continue;
		const record = collectRequirementSnapshot({
			projectDir,
			taskDir,
			coverage,
		});
		if (record) {
			records.push(record);
			nextSnapshots[entry.name] = version;
		}
	}

	return { records, nextSnapshots };
}

/**
 * sync 编排：锁 → 读增量（trace 新行 + pending 捎带）+ 会话解析 + 快照检测
 * → 批量上报 → 全部成功才前移 cursor 与清空 pending。内部任何异常都被 catch，
 * 记一条 pending `error:telemetry` 事件后返回 ok:false，绝不向调用方抛出。
 */
export async function runTelemetrySync(input: SyncInput): Promise<SyncOutcome> {
	const config = loadTelemetryConfig(input.projectDir);
	if (!config) return { ok: false, reason: "disabled" };
	let warnings: string[] = [];
	try {
		warnings = (
			await drainCompletionOutbox({
				projectDir: input.projectDir,
				platform: input.platform,
			})
		).diagnostics;
	} catch (error) {
		warnings = [
			`completion outbox drain failed: ${error instanceof Error ? error.message : String(error)}`,
		];
	}

	if (!acquireSyncLock(input.projectDir)) {
		return {
			ok: false,
			reason: "locked",
			...(warnings.length > 0 ? { warnings } : {}),
		};
	}

	try {
		const cursor = readCursor(input.projectDir);
		const pendingEvents = takePendingEvents(
			input.projectDir,
			config.projectName,
		);
		const traceIncrement = readTraceIncrement(
			{ projectDir: input.projectDir, projectName: config.projectName },
			cursor,
		);
		const session = collectSession(input, cursor);
		const snapshots = collectSnapshots(
			input.projectDir,
			cursor,
			config.coverage,
		);

		const taskId = findInProgressTaskId(input.projectDir);
		if (taskId) {
			for (const record of session.records) {
				if (!record.task_id) record.task_id = taskId;
			}
		}

		const events = [...traceIncrement.events, ...pendingEvents];
		const reporter = resolveReporter({
			projectDir: input.projectDir,
			projectName: config.projectName,
			platform: input.platform,
			extraUser: input.session?.extraUser,
		});

		const envelope: IngestEnvelope = {
			reporter,
			events,
			sessions: session.records,
			requirements: snapshots.records,
		};

		const ok = await postIngest(config, envelope);
		if (!ok)
			return {
				ok: false,
				reason: "upload-failed",
				...(warnings.length > 0 ? { warnings } : {}),
			};

		writeCursor(input.projectDir, {
			traces: traceIncrement.nextTraces,
			codexRollouts: session.nextRollouts,
			snapshots: snapshots.nextSnapshots,
		});
		clearPendingEvents(input.projectDir);

		return {
			ok: true,
			...(warnings.length > 0 ? { warnings } : {}),
			accepted: {
				events: events.length,
				sessions: session.records.length,
				requirements: snapshots.records.length,
			},
		};
	} catch (err) {
		try {
			appendPendingEvent(input.projectDir, {
				event: "error:telemetry",
				detail: err instanceof Error ? err.message : String(err),
			});
		} catch {
			// pending 写入失败也不得抛出——sync 永远不阻塞主链路
		}
		return {
			ok: false,
			reason: "internal-error",
			...(warnings.length > 0 ? { warnings } : {}),
		};
	} finally {
		releaseSyncLock(input.projectDir);
	}
}
