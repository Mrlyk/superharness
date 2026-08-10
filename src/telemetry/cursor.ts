import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

export interface TelemetryCursor {
	traces: Record<string, number>;
	codexRollouts: Record<string, number>;
	snapshots: Record<string, string>;
}

function telemetryDir(projectDir: string): string {
	return join(projectDir, ".superharness", "telemetry");
}

function cursorPath(projectDir: string): string {
	return join(telemetryDir(projectDir), "cursor.json");
}

function lockPath(projectDir: string): string {
	return join(telemetryDir(projectDir), "sync.lock");
}

function numericOffsets(value: unknown): Record<string, number> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, number] => typeof entry[1] === "number",
		),
	);
}

function snapshotVersions(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
}

/** 读取 cursor.json，缺失时返回空 cursor（三段均为空对象）。 */
export function readCursor(projectDir: string): TelemetryCursor {
	const path = cursorPath(projectDir);
	if (!existsSync(path)) {
		return { traces: {}, codexRollouts: {}, snapshots: {} };
	}
	try {
		const raw = JSON.parse(readFileSync(path, "utf-8")) as Record<
			string,
			unknown
		>;
		return {
			traces: numericOffsets(raw.traces),
			codexRollouts: numericOffsets(raw.codexRollouts),
			snapshots: snapshotVersions(raw.snapshots),
		};
	} catch {
		return { traces: {}, codexRollouts: {}, snapshots: {} };
	}
}

/** 原子写 cursor.json：先写临时文件再 rename，避免并发/中断写出半文件。 */
export function writeCursor(projectDir: string, cursor: TelemetryCursor): void {
	const dir = telemetryDir(projectDir);
	mkdirSync(dir, { recursive: true });
	const path = cursorPath(projectDir);
	const tmpPath = `${path}.tmp-${process.pid}`;
	writeFileSync(tmpPath, JSON.stringify(cursor, null, 2));
	renameSync(tmpPath, path);
}

const STALE_LOCK_MS = 10 * 60 * 1000;

/**
 * 以 O_EXCL 独占创建锁文件；已存在且未超过 10 分钟视为占用返回 false，
 * 超过 10 分钟视为陈旧锁，强占后返回 true。
 */
function createLockFile(path: string): boolean {
	try {
		const fd = openSync(path, "wx");
		writeFileSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
		closeSync(fd);
		return true;
	} catch {
		return false;
	}
}

export function acquireSyncLock(projectDir: string): boolean {
	const dir = telemetryDir(projectDir);
	mkdirSync(dir, { recursive: true });
	const path = lockPath(projectDir);
	if (createLockFile(path)) return true;

	try {
		const stat = statSync(path);
		if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
			rmSync(path, { force: true });
			return createLockFile(path);
		}
	} catch {
		// stat 失败视为不可强占
	}
	return false;
}

export function releaseSyncLock(projectDir: string): void {
	rmSync(lockPath(projectDir), { force: true });
}
