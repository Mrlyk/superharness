import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TelemetryCursor } from "../../../src/telemetry/cursor.js";
import {
	parseCodexRollout,
	scanCodexOffline,
} from "../../../src/telemetry/session-codex.js";

const FIXTURES_DIR = join(__dirname, "fixtures");

describe("parseCodexRollout", () => {
	let workDir: string;

	beforeEach(() => {
		workDir = mkdtempSync(join(tmpdir(), "sh-telemetry-codex-"));
	});

	afterEach(() => {
		rmSync(workDir, { recursive: true, force: true });
	});

	it("maps the last token_count entry's cumulative usage onto TelemetrySessionRecord", () => {
		const rollout = readFileSync(
			join(FIXTURES_DIR, "codex-rollout.jsonl"),
			"utf-8",
		);
		const rolloutPath = join(workDir, "rollout.jsonl");
		writeFileSync(rolloutPath, rollout);

		const result = parseCodexRollout(rolloutPath);

		expect(result).not.toBeNull();
		expect(result?.session_id).toBe("codex-session-001");
		expect(result?.model).toBe("gpt-5.5");
		expect(result?.tokens_input).toBe(2000);
		expect(result?.tokens_output).toBe(400);
		expect(result?.tokens_cached).toBe(200);
		expect(result?.tokens_reasoning).toBe(120);
		expect(result?.tokens_total).toBe(2720);
		// 2 条 user_message
		expect(result?.prompts).toBe(2);
	});

	it("returns null when the rollout file does not exist", () => {
		const result = parseCodexRollout(join(workDir, "missing.jsonl"));
		expect(result).toBeNull();
	});
});

describe("scanCodexOffline", () => {
	let sessionsDir: string;
	let emptyCursor: TelemetryCursor;

	beforeEach(() => {
		sessionsDir = mkdtempSync(join(tmpdir(), "sh-telemetry-codex-sessions-"));
		emptyCursor = { traces: {}, codexRollouts: {}, snapshots: {} };
	});

	afterEach(() => {
		rmSync(sessionsDir, { recursive: true, force: true });
	});

	it("picks only unseen rollouts for this cwd", () => {
		const dayDir = join(sessionsDir, "2026", "07", "28");
		mkdirSync(dayDir, { recursive: true });

		const matchingContent = [
			JSON.stringify({
				timestamp: "2026-07-28T10:00:00.000Z",
				type: "session_meta",
				payload: { id: "codex-session-a", cwd: "/Users/example/project" },
			}),
			JSON.stringify({
				timestamp: "2026-07-28T10:00:01.000Z",
				type: "turn_context",
				payload: { model: "gpt-5.5" },
			}),
		].join("\n");
		const matchingPath = join(dayDir, "rollout-a.jsonl");
		writeFileSync(matchingPath, matchingContent);

		const mismatchContent = [
			JSON.stringify({
				timestamp: "2026-07-28T09:00:00.000Z",
				type: "session_meta",
				payload: { id: "codex-session-b", cwd: "/Users/example/other" },
			}),
		].join("\n");
		const mismatchPath = join(dayDir, "rollout-b.jsonl");
		writeFileSync(mismatchPath, mismatchContent);

		// cursor 已记其一（cwd 不匹配的那个），模拟其 mtime 已被记录过
		const seenTime = new Date("2026-07-29T00:00:00.000Z");
		utimesSync(mismatchPath, seenTime, seenTime);
		const mismatchRelKey = join("2026", "07", "28", "rollout-b.jsonl");
		const cursor: TelemetryCursor = {
			traces: {},
			codexRollouts: { [mismatchRelKey]: seenTime.getTime() },
			snapshots: {},
		};

		const result = scanCodexOffline({
			sessionsDir,
			projectCwd: "/Users/example/project",
			cursor,
		});

		expect(result.records).toHaveLength(1);
		expect(result.records[0]?.session_id).toBe("codex-session-a");
		const matchingRelKey = join("2026", "07", "28", "rollout-a.jsonl");
		expect(result.nextRollouts[matchingRelKey]).toBeDefined();
		expect(result.nextRollouts[mismatchRelKey]).toBe(seenTime.getTime());
	});

	it("returns no records when the cursor is empty and cwd never matches", () => {
		const result = scanCodexOffline({
			sessionsDir,
			projectCwd: "/Users/example/project",
			cursor: emptyCursor,
		});
		expect(result.records).toHaveLength(0);
	});
});
