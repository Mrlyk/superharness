import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TelemetryCursor } from "../../../src/telemetry/cursor.js";
import {
	readTaskTraceRecords,
	readTraceIncrement,
} from "../../../src/telemetry/trace-reader.js";

describe("readTraceIncrement", () => {
	let projectDir: string;
	let shDir: string;
	let emptyCursor: TelemetryCursor;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-trace-"));
		shDir = join(projectDir, ".superharness");
		mkdirSync(shDir, { recursive: true });
		emptyCursor = { traces: {}, codexRollouts: {}, snapshots: {} };
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("only returns unread lines according to cursor offset", () => {
		const line1 = `${JSON.stringify({ ts: "2026-07-30T10:00:00Z", phase: "plan", event: "workflow:start", detail: "第一行" })}\n`;
		const line2 = `${JSON.stringify({ ts: "2026-07-30T10:01:00Z", phase: "plan", event: "task:transition", detail: "plan -> implement", from: "plan", to: "implement" })}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), line1 + line2);

		const cursor: TelemetryCursor = {
			traces: { "trace.jsonl": Buffer.byteLength(line1, "utf-8") },
			codexRollouts: {},
			snapshots: {},
		};
		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			cursor,
		);
		expect(result.events).toHaveLength(1);
		expect(result.events[0]?.event).toBe("task:transition");
		expect(result.events[0]?.detail_meta).toEqual({
			from: "plan",
			to: "implement",
		});
		expect(result.nextTraces["trace.jsonl"]).toBe(
			Buffer.byteLength(line1 + line2, "utf-8"),
		);
	});

	it("does not consume a trailing incomplete line", () => {
		const line1 = `${JSON.stringify({ ts: "2026-07-30T10:00:00Z", phase: "plan", event: "workflow:start", detail: "完整行" })}\n`;
		const halfLine = `{"ts":"2026-07-30T10:02:00Z","phase":"plan"`;
		writeFileSync(join(shDir, "trace.jsonl"), line1 + halfLine);

		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(result.events).toHaveLength(1);
		expect(result.nextTraces["trace.jsonl"]).toBe(
			Buffer.byteLength(line1, "utf-8"),
		);
	});

	it("attributes task_id from the task directory name", () => {
		const taskDir = join(shDir, "tasks", "07-30-telemetry");
		mkdirSync(taskDir, { recursive: true });
		const line = `${JSON.stringify({ ts: "2026-07-30T10:00:00Z", phase: "implement", event: "implement:start", detail: "start", task: 2 })}\n`;
		writeFileSync(join(taskDir, "trace.jsonl"), line);

		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(result.events).toHaveLength(1);
		expect(result.events[0]?.task_id).toBe("07-30-telemetry");
		expect(result.events[0]?.task_item).toBe(2);
	});

	it("redacts user:prompt detail while keeping error: message", () => {
		const promptLine = `${JSON.stringify({ ts: "2026-07-30T10:00:00Z", phase: "plan", event: "user:prompt", detail: "这是用户输入的需求原文，绝不能上报" })}\n`;
		const errorLine = `${JSON.stringify({ ts: "2026-07-30T10:01:00Z", phase: "implement", event: "error:telemetry", detail: "sync failed: ECONNREFUSED" })}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), promptLine + errorLine);

		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(result.events).toHaveLength(2);
		const prompt = result.events[0];
		const error = result.events[1];
		expect(prompt?.detail_meta).toBeUndefined();
		expect(JSON.stringify(prompt)).not.toContain("绝不能上报");
		expect(error?.detail_meta).toEqual({
			message: "sync failed: ECONNREFUSED",
		});
	});

	it("uploads a sanitized agent failure reason without notification detail", () => {
		const line = `${JSON.stringify({
			ts: "2026-07-30T10:02:00Z",
			phase: "check",
			event: "agent:notification",
			detail: "agent-7 failed: private output",
			status: "failed",
			reason: "provider-529",
		})}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), line);

		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(result.events[0]?.detail_meta).toEqual({
			status: "failed",
			reason: "provider-529",
		});
		expect(JSON.stringify(result.events[0])).not.toContain("private output");
	});

	it("normalizes legacy task notification prompts before upload", () => {
		const line = `${JSON.stringify({
			ts: "2026-07-30T10:03:00Z",
			phase: "check",
			event: "user:prompt",
			detail:
				"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>Claude API 529</summary></task-notification>",
		})}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), line);

		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(result.events[0]).toMatchObject({
			event: "agent:notification",
			detail_meta: {
				status: "failed",
				reason: "provider-529",
			},
		});
	});

	it("generates the same event_uuid when the same line is read twice", () => {
		const line = `${JSON.stringify({ ts: "2026-07-30T10:00:00Z", phase: "plan", event: "workflow:start", detail: "同一行" })}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), line);

		const first = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		const second = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(first.events[0]?.event_uuid).toBe(second.events[0]?.event_uuid);
	});

	it("resets offset and rereads from start when the file shrinks below cursor", () => {
		const line = `${JSON.stringify({ ts: "2026-07-30T10:05:00Z", phase: "plan", event: "workflow:start", detail: "重建后的第一行" })}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), line);

		// cursor 记录的 offset 大于当前文件大小（文件被截断/重建过）。
		const cursor: TelemetryCursor = {
			traces: { "trace.jsonl": Buffer.byteLength(line, "utf-8") + 500 },
			codexRollouts: {},
			snapshots: {},
		};
		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			cursor,
		);
		expect(result.events).toHaveLength(1);
		expect(result.events[0]?.event).toBe("workflow:start");
		expect(result.nextTraces["trace.jsonl"]).toBe(
			Buffer.byteLength(line, "utf-8"),
		);
	});

	it("skips lines that fail to parse as JSON", () => {
		writeFileSync(join(shDir, "trace.jsonl"), "not json at all\n");
		const result = readTraceIncrement(
			{ projectDir, projectName: "canonical-project" },
			emptyCursor,
		);
		expect(result.events).toHaveLength(0);
		expect(result.nextTraces["trace.jsonl"]).toBe(
			Buffer.byteLength("not json at all\n", "utf-8"),
		);
	});

	it("uses the explicit canonical project name for matching trace UUIDs", () => {
		const line = `${JSON.stringify({ ts: "2026-07-30T10:00:00Z", event: "workflow:start" })}\n`;
		writeFileSync(join(shDir, "trace.jsonl"), line);
		const secondProjectDir = mkdtempSync(
			join(tmpdir(), "sh-telemetry-trace-worktree-"),
		);
		mkdirSync(join(secondProjectDir, ".superharness"), { recursive: true });
		writeFileSync(join(secondProjectDir, ".superharness", "trace.jsonl"), line);

		try {
			const first = readTraceIncrement(
				{ projectDir, projectName: "canonical-project" },
				emptyCursor,
			);
			const second = readTraceIncrement(
				{ projectDir: secondProjectDir, projectName: "canonical-project" },
				emptyCursor,
			);
			expect(first.events[0]?.event_uuid).toBe(second.events[0]?.event_uuid);
		} finally {
			rmSync(secondProjectDir, { recursive: true, force: true });
		}
	});

	it("reads only the selected task trace and sanitized additional completion lines", () => {
		writeFileSync(
			join(shDir, "trace.jsonl"),
			`${JSON.stringify({ ts: "2026-07-30T10:00:00Z", event: "project:event" })}\n`,
		);
		for (const taskId of ["selected-task", "other-task"]) {
			const taskDir = join(shDir, "tasks", taskId);
			mkdirSync(taskDir, { recursive: true });
			writeFileSync(
				join(taskDir, "trace.jsonl"),
				`${JSON.stringify({ ts: "2026-07-30T10:01:00Z", event: `${taskId}:event`, detail: "private detail" })}\n`,
			);
		}

		const records = readTaskTraceRecords({
			projectDir,
			projectName: "canonical-project",
			taskId: "selected-task",
			additionalLines: [
				JSON.stringify({
					ts: "2026-07-30T10:02:00Z",
					event: "task:transition",
					detail: "completion detail",
				}),
			],
		});

		expect(records).toHaveLength(2);
		expect(records.map((record) => record.event)).toEqual([
			"selected-task:event",
			"task:transition",
		]);
		expect(records.every((record) => record.task_id === "selected-task")).toBe(
			true,
		);
		expect(JSON.stringify(records)).not.toContain("private detail");
		expect(JSON.stringify(records)).not.toContain("completion detail");
	});
});
