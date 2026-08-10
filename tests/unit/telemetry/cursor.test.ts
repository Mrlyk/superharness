import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	acquireSyncLock,
	readCursor,
	releaseSyncLock,
	writeCursor,
} from "../../../src/telemetry/cursor.js";

describe("telemetry cursor", () => {
	let projectDir: string;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-cursor-"));
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("returns an empty cursor when no file exists", () => {
		expect(readCursor(projectDir)).toEqual({
			traces: {},
			codexRollouts: {},
			snapshots: {},
		});
	});

	it("round-trips a written cursor", () => {
		const cursor = {
			traces: { "trace.jsonl": 42 },
			codexRollouts: { "2026/07/30/a.jsonl": 1000 },
			snapshots: { "07-30-telemetry": "2026-07-30T10:00:00Z" },
		};
		writeCursor(projectDir, cursor);
		expect(readCursor(projectDir)).toEqual(cursor);
	});

	it("normalizes independently malformed legacy cursor sections", () => {
		const telemetryDir = join(projectDir, ".superharness", "telemetry");
		mkdirSync(telemetryDir, { recursive: true });
		writeFileSync(
			join(telemetryDir, "cursor.json"),
			JSON.stringify({
				traces: { "trace.jsonl": "invalid" },
				codexRollouts: { "rollout.jsonl": 12 },
				snapshots: ["legacy-mtime"],
			}),
		);

		expect(readCursor(projectDir)).toEqual({
			traces: {},
			codexRollouts: { "rollout.jsonl": 12 },
			snapshots: {},
		});
	});

	it("acquires and releases the sync lock", () => {
		expect(acquireSyncLock(projectDir)).toBe(true);
		expect(acquireSyncLock(projectDir)).toBe(false);
		releaseSyncLock(projectDir);
		expect(acquireSyncLock(projectDir)).toBe(true);
		releaseSyncLock(projectDir);
	});

	it("force-acquires a stale lock older than 10 minutes", () => {
		expect(acquireSyncLock(projectDir)).toBe(true);
		const lockPath = join(
			projectDir,
			".superharness",
			"telemetry",
			"sync.lock",
		);
		const staleTime = new Date(Date.now() - 11 * 60 * 1000);
		utimesSync(lockPath, staleTime, staleTime);
		expect(acquireSyncLock(projectDir)).toBe(true);
		releaseSyncLock(projectDir);
	});
});
