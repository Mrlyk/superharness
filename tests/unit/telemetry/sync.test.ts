import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	prepareCompletionBundle,
	sealCompletionBundle,
} from "../../../src/telemetry/completion-sync.js";
import {
	appendPendingEvent,
	runTelemetrySync,
} from "../../../src/telemetry/sync.js";
import type { IngestEnvelope } from "../../../src/telemetry/wire.js";

const TRANSCRIPT_FIXTURE = fileURLToPath(
	new URL("./fixtures/claude-transcript.jsonl", import.meta.url),
);

let projectDir: string;
let requests: {
	url: string | undefined;
	headers: Record<string, string | string[] | undefined>;
	body: IngestEnvelope;
}[];
let respondWith: number;
let responseSequence: number[];
let server: ReturnType<typeof createServer>;
let endpoint: string;

function git(args: string[], env?: Record<string, string>): void {
	execFileSync("git", ["-C", projectDir, ...args], {
		env: { ...process.env, ...env },
	});
}

function commit(
	files: Record<string, string>,
	message: string,
	isoDate: string,
): string {
	for (const [path, content] of Object.entries(files)) {
		const fullPath = join(projectDir, path);
		mkdirSync(join(fullPath, ".."), { recursive: true });
		writeFileSync(fullPath, content);
	}
	git(["add", "-A"]);
	git(["commit", "-m", message], {
		GIT_AUTHOR_DATE: isoDate,
		GIT_COMMITTER_DATE: isoDate,
	});
	return execFileSync("git", ["-C", projectDir, "rev-parse", "HEAD"], {
		encoding: "utf-8",
	}).trim();
}

function writeConfig(): void {
	writeFileSync(
		join(projectDir, ".superharness", "config.yaml"),
		[
			"project:",
			"  name: canonical-project",
			"telemetry:",
			"  enabled: true",
			`  endpoint: ${endpoint}`,
			"  api_key: team-key",
			"",
		].join("\n"),
	);
}

function writeTrace(lines: unknown[]): void {
	writeFileSync(
		join(projectDir, ".superharness", "trace.jsonl"),
		`${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
	);
}

function writeTaskJson(taskDir: string, content: unknown): void {
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify(content, null, "\t"),
	);
}

beforeEach(async () => {
	projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-sync-"));
	mkdirSync(join(projectDir, ".superharness"), { recursive: true });
	git(["init", "-q", "-b", "main"]);
	git(["config", "user.email", "test@example.com"]);
	git(["config", "user.name", "Test"]);

	requests = [];
	respondWith = 200;
	responseSequence = [];
	server = createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
		});
		req.on("end", () => {
			requests.push({
				url: req.url,
				headers: req.headers,
				body: JSON.parse(raw || "{}") as IngestEnvelope,
			});
			const status = responseSequence.shift() ?? respondWith;
			if (status !== 200) {
				res.writeHead(status);
				res.end("boom");
				return;
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					accepted: { events: 1, sessions: 0, requirements: 0 },
				}),
			);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, resolve));
	// endpoint 配置为 API base；/ingest 由 postIngest 追加。
	endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/telemetry`;
});

afterEach(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
	rmSync(projectDir, { recursive: true, force: true });
});

describe("runTelemetrySync", () => {
	it("drains the completion outbox before full collection and exposes its diagnostics", async () => {
		writeConfig();
		const baseSha = commit(
			{ "README.md": "fixture\n" },
			"fixture",
			"2026-08-04T10:00:00.000Z",
		);
		const taskDir = join(projectDir, ".superharness", "tasks", "drain-task");
		mkdirSync(taskDir, { recursive: true });
		writeTaskJson(taskDir, {
			name: "drain-task",
			phase: "check",
			implementation: { base_sha: baseSha },
			created_at: "2026-08-04T10:00:00.000Z",
		});
		writeTrace([{ ts: "2026-08-04T10:00:00.000Z", event: "workflow:start" }]);
		const prepared = prepareCompletionBundle({
			projectDir,
			taskDir,
			taskId: "drain-task",
			projectName: "canonical-project",
			endpoint,
			platform: "claude-code",
			completionVersion: "2026-08-04T10:01:00.000Z",
			taskOverride: {
				phase: "complete",
				completed_at: "2026-08-04T10:01:00.000Z",
			},
			additionalTraceLines: [
				JSON.stringify({
					ts: "2026-08-04T10:01:00.000Z",
					phase: "complete",
					event: "task:transition",
					to: "complete",
				}),
			],
		});
		sealCompletionBundle({ preparedPath: prepared.preparedPath });
		responseSequence = [503, 200];

		const outcome = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
		});

		expect(outcome).toMatchObject({
			ok: true,
			warnings: ["completion outbox retained: upload-failed (1)"],
		});
		expect(requests).toHaveLength(2);
		expect(requests[0]?.body.sessions).toEqual([]);
		expect(requests[0]?.body.requirements).toHaveLength(1);
		expect(requests[1]?.body.events).toHaveLength(1);
		expect(
			existsSync(
				prepared.preparedPath.replace(".prepared.json", ".ready.json"),
			),
		).toBe(true);
		const cursor = JSON.parse(
			readFileSync(
				join(projectDir, ".superharness", "telemetry", "cursor.json"),
				"utf-8",
			),
		) as { traces: Record<string, number> };
		expect(cursor.traces["trace.jsonl"]).toBeGreaterThan(0);
	});

	it("reports increments, session, snapshot and advances cursor", async () => {
		writeConfig();
		writeTrace([
			{ ts: "2026-07-30T09:00:00Z", phase: "plan", event: "workflow:start" },
			{
				ts: "2026-07-30T09:01:00Z",
				phase: "implement",
				event: "task:transition",
				from: "plan",
				to: "implement",
			},
		]);
		appendPendingEvent(projectDir, {
			event: "cli:init",
			detail: "v2.2.0 ok",
		});
		appendPendingEvent(projectDir, {
			event: "error:telemetry",
			detail: "boom",
		});

		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-29T09:00:00Z",
		);
		const commit1 = commit(
			{ "src/a.js": "a\n" },
			"item1",
			"2026-07-29T09:30:00Z",
		);
		const taskDir = join(projectDir, ".superharness", "tasks", "fixture-task");
		mkdirSync(taskDir, { recursive: true });
		writeTaskJson(taskDir, {
			name: "fixture-task",
			profile: "full",
			phase: "complete",
			completed_at: "2026-07-29T09:30:00.000Z",
			implementation: { base_sha: baseSha },
			tasks: [{ id: 1, name: "item 1", status: "completed", commit: commit1 }],
			created_at: "2026-07-29T09:00:00Z",
		});
		writeFileSync(
			join(taskDir, "trace.jsonl"),
			`${JSON.stringify({
				ts: "2026-07-29T09:00:00Z",
				phase: "plan",
				event: "workflow:start",
			})}\n`,
		);

		const outcome = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});

		expect(outcome).toEqual({
			ok: true,
			accepted: { events: 5, sessions: 1, requirements: 1 },
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.url).toBe("/api/v1/telemetry/ingest");
		const envelope = requests[0]?.body as IngestEnvelope;
		expect(envelope.reporter.platform).toBe("claude-code");
		expect(envelope.reporter.project).toBe("canonical-project");
		expect(envelope.events).toHaveLength(5);
		expect(envelope.sessions).toHaveLength(1);
		expect(envelope.sessions[0]?.session_id).toBe("sess-cc-001");
		expect(envelope.requirements).toHaveLength(1);
		expect(envelope.requirements[0]?.task_id).toBe("fixture-task");

		// pending 已清空、cursor 已前移
		expect(
			existsSync(
				join(projectDir, ".superharness", "telemetry", "pending-events.jsonl"),
			),
		).toBe(false);
		const cursor = JSON.parse(
			readFileSync(
				join(projectDir, ".superharness", "telemetry", "cursor.json"),
				"utf-8",
			),
		);
		expect(cursor.snapshots["fixture-task"]).toBeDefined();

		// 二次 sync：events=0（trace 无新增、pending 已清空、快照已记）
		const second = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(second.ok).toBe(true);
		expect(second.accepted).toEqual({
			events: 0,
			sessions: 1,
			requirements: 0,
		});
	});

	it("uses completion versions despite mtime changes and upgrades a legacy cursor once", async () => {
		writeConfig();
		const baseSha = commit(
			{ "src/base.js": "base\n" },
			"base",
			"2026-07-29T09:00:00Z",
		);
		const commit1 = commit(
			{ "src/a.js": "a\n" },
			"item1",
			"2026-07-29T09:30:00Z",
		);
		const taskDir = join(projectDir, ".superharness", "tasks", "reopen-task");
		mkdirSync(taskDir, { recursive: true });
		writeTaskJson(taskDir, {
			name: "reopen-task",
			profile: "full",
			phase: "complete",
			completed_at: "2026-07-29T09:10:00.000Z",
			implementation: { base_sha: baseSha },
			tasks: [{ id: 1, name: "item 1", status: "completed", commit: commit1 }],
			created_at: "2026-07-29T09:00:00Z",
		});
		const tracePath = join(taskDir, "trace.jsonl");
		writeFileSync(
			tracePath,
			`${[
				JSON.stringify({
					ts: "2026-07-29T09:00:00Z",
					phase: "plan",
					event: "workflow:start",
				}),
				JSON.stringify({
					ts: "2026-07-29T09:10:00Z",
					phase: "complete",
					event: "task:transition",
					from: "check",
					to: "complete",
				}),
			].join("\n")}\n`,
		);

		const first = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(first.ok).toBe(true);
		// 09:00→09:10 事件 + 09:00/09:30 commit 边界：10 + 20 = 30min
		const firstReq = (requests[0]?.body as IngestEnvelope).requirements[0];
		expect(firstReq?.active_minutes).toBe(30);

		// 水位由完成版本决定，单独的文件 mtime 变化不能触发重报。
		const cursorPath = join(
			projectDir,
			".superharness",
			"telemetry",
			"cursor.json",
		);
		const stored = (
			JSON.parse(readFileSync(cursorPath, "utf-8")) as {
				snapshots: Record<string, string>;
			}
		).snapshots["reopen-task"];
		expect(stored).toBe("completed:2026-07-29T09:10:00.000Z");

		const changedMtime = new Date("2030-07-29T10:00:00.000Z");
		utimesSync(tracePath, changedMtime, changedMtime);
		requests.length = 0;
		const mtimeOnly = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(mtimeOnly.accepted?.requirements).toBe(0);
		expect(requests).toHaveLength(1);

		// 旧 mtime cursor 兼容重传一次，成功后立刻升级到完成版本。
		writeFileSync(
			cursorPath,
			JSON.stringify({
				traces: {},
				codexRollouts: {},
				snapshots: { "reopen-task": "2026-07-29T10:00:00.000Z" },
			}),
		);
		requests.length = 0;
		const legacy = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(legacy.accepted?.requirements).toBe(1);
		expect(
			(
				JSON.parse(readFileSync(cursorPath, "utf-8")) as {
					snapshots: Record<string, string>;
				}
			).snapshots["reopen-task"],
		).toBe("completed:2026-07-29T09:10:00.000Z");

		requests.length = 0;
		const upgraded = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(upgraded.accepted?.requirements).toBe(0);

		// reopen 修复后 re-complete：trace 追加 qa 返工与再次 complete
		appendFileSync(
			tracePath,
			`${[
				JSON.stringify({
					ts: "2026-07-29T11:00:00Z",
					phase: "implement",
					event: "task:transition",
					from: "qa",
					to: "implement",
				}),
				JSON.stringify({
					ts: "2026-07-29T11:20:00Z",
					phase: "complete",
					event: "task:transition",
					from: "check",
					to: "complete",
				}),
			].join("\n")}\n`,
		);
		writeTaskJson(taskDir, {
			name: "reopen-task",
			profile: "full",
			phase: "complete",
			completed_at: "2026-07-29T11:20:00.000Z",
			implementation: { base_sha: baseSha },
			tasks: [{ id: 1, name: "item 1", status: "completed", commit: commit1 }],
			created_at: "2026-07-29T09:00:00Z",
		});

		requests.length = 0;
		const second = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(second.ok).toBe(true);
		expect(second.accepted?.requirements).toBe(1);
		const reported = (requests[0]?.body as IngestEnvelope).requirements[0];
		// 原 30min + 追加 11:00→11:20 的 20min；09:30→11:00 中断 90min 被 gap 规则剔除
		expect(reported?.active_minutes).toBe(50);
		expect(reported?.finished_at).toContain("11:20");

		// 来源未再变化：第三次 sync 不重报
		requests.length = 0;
		const third = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
			session: { transcriptPath: TRANSCRIPT_FIXTURE },
		});
		expect(third.ok).toBe(true);
		expect(third.accepted?.requirements).toBe(0);
	});

	it("keeps events appended during upload for the next sync (rename-then-read)", async () => {
		writeConfig();
		appendPendingEvent(projectDir, { event: "cli:init", detail: "first" });

		// 模拟上报窗口期的并发 append：服务端收到请求时再追加一条 pending 事件。
		let appendedDuringUpload = false;
		server.removeAllListeners("request");
		server.on("request", (req, res) => {
			req.on("data", () => {});
			req.on("end", () => {
				if (!appendedDuringUpload) {
					appendedDuringUpload = true;
					appendPendingEvent(projectDir, {
						event: "error:hook",
						detail: "arrived mid-upload",
					});
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						accepted: { events: 1, sessions: 0, requirements: 0 },
					}),
				);
			});
		});

		const outcome = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
		});
		expect(outcome.ok).toBe(true);

		const pendingFile = join(
			projectDir,
			".superharness",
			"telemetry",
			"pending-events.jsonl",
		);
		const stagedFile = join(
			projectDir,
			".superharness",
			"telemetry",
			"pending-events.syncing.jsonl",
		);
		// 上报期间追加的事件保留在主文件，暂存文件已清理。
		expect(existsSync(stagedFile)).toBe(false);
		expect(existsSync(pendingFile)).toBe(true);
		expect(readFileSync(pendingFile, "utf-8")).toContain("arrived mid-upload");
	});

	it("does not advance cursor when the server responds with 500", async () => {
		writeConfig();
		writeTrace([
			{ ts: "2026-07-30T09:00:00Z", phase: "plan", event: "workflow:start" },
		]);
		respondWith = 500;

		const outcome = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
		});

		expect(outcome.ok).toBe(false);
		expect(outcome.reason).toBe("upload-failed");
		expect(
			existsSync(join(projectDir, ".superharness", "telemetry", "cursor.json")),
		).toBe(false);
	});

	it("short-circuits with zero requests when telemetry is disabled", async () => {
		writeFileSync(
			join(projectDir, ".superharness", "config.yaml"),
			"telemetry:\n  enabled: false\n",
		);

		const outcome = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
		});

		expect(outcome).toEqual({ ok: false, reason: "disabled" });
		expect(requests).toHaveLength(0);
	});

	it("returns reason locked when the sync lock is already held", async () => {
		writeConfig();
		mkdirSync(join(projectDir, ".superharness", "telemetry"), {
			recursive: true,
		});
		writeFileSync(
			join(projectDir, ".superharness", "telemetry", "sync.lock"),
			`${process.pid}\n${new Date().toISOString()}\n`,
		);

		const outcome = await runTelemetrySync({
			projectDir,
			platform: "claude-code",
		});

		expect(outcome).toEqual({ ok: false, reason: "locked" });
		expect(requests).toHaveLength(0);
	});
});
