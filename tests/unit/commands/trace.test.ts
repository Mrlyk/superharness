import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	type TraceEvent,
	buildPathSummary,
	buildReviewTraceSummary,
	buildTaskPathSummary,
	collectAnomalies,
} from "../../../src/commands/trace.js";
import { runDocumentReview } from "../../../src/review/runtime.js";

const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function ev(partial: Partial<TraceEvent> & { event: string }): TraceEvent {
	return {
		ts: "2026-07-06T09:00:00Z",
		phase: "implement",
		detail: "",
		...partial,
	} as TraceEvent;
}

describe("buildReviewTraceSummary", () => {
	it("summarizes PRD and Plan reviews independently", () => {
		const events: TraceEvent[] = [
			ev({
				event: "review:requested",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 1,
			}),
			ev({
				event: "review:verdict",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 1,
				verdict: "REVISE",
			}),
			ev({
				event: "review:requested",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 2,
			}),
			ev({
				event: "review:resolved",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 2,
				verdict: "APPROVED",
			}),
			ev({
				event: "review:requested",
				phase: "review",
				target: "plan",
				provider: "qoder",
				round: 1,
			}),
			ev({
				event: "review:verdict",
				phase: "review",
				target: "plan",
				provider: "qoder",
				round: 1,
				verdict: "APPROVED",
			}),
		];

		expect(buildReviewTraceSummary(events)).toEqual([
			"  PRD: provider=codex | round=2 | status=APPROVED",
			"  Plan: provider=qoder | round=1 | status=APPROVED",
		]);
	});
});

describe("collectAnomalies", () => {
	it("reports review failures, unparsed output, and halted rounds", () => {
		const events: TraceEvent[] = [
			ev({
				event: "review:failed",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 1,
				reason: "invocation-failed",
				detail: "connection refused",
			}),
			ev({
				event: "review:failed",
				phase: "review",
				target: "plan",
				provider: "qoder",
				round: 2,
				reason: "unparsed",
				detail: "missing signal",
			}),
			ev({
				event: "review:halted",
				phase: "review",
				target: "prd",
				provider: "claude-code",
				round: 4,
				reason: "max-rounds",
				detail: "maximum automatic review rounds reached",
			}),
		];

		expect(collectAnomalies(events)).toEqual([
			"- PRD review round 1 (codex): 调用失败 — connection refused",
			"- Plan review round 2 (qoder): 输出无法解析 — missing signal",
			"- PRD review round 4 (claude-code): 三轮未收敛，等待用户裁决 — maximum automatic review rounds reached",
		]);
	});

	it("does not report a halted review as awaiting a decision after resolution", () => {
		const events: TraceEvent[] = [
			ev({
				event: "review:halted",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 3,
				reason: "max-rounds",
			}),
			ev({
				event: "review:resolved",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 3,
			}),
		];

		expect(collectAnomalies(events)).toEqual([]);
	});

	it("flags verdict FAIL, blocked status, rework rounds, unparsed, and gaps", () => {
		const events: TraceEvent[] = [
			ev({ event: "implement:start", task: 1, round: 1 }),
			ev({
				event: "task-reviewer:start",
				phase: "check",
				task: 1,
				round: 1,
			}),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				task: 1,
				round: 1,
				detail: "SPEC=FAIL QUALITY=FAIL findings=2",
			}),
			ev({ event: "implement:start", task: 1, round: 2 }),
			ev({ event: "implement:status", task: 2, round: 1, detail: "BLOCKED" }),
			ev({ event: "task-reviewer:verdict_unparsed", task: 3, detail: "tail" }),
			ev({ event: "task-reviewer:start", phase: "check", task: 4, round: 1 }),
		];
		const anomalies = collectAnomalies(events);
		expect(
			anomalies.some((a) => a.includes("Task 1") && a.includes("FAIL")),
		).toBe(true);
		expect(
			anomalies.some((a) => a.includes("Task 2") && a.includes("BLOCKED")),
		).toBe(true);
		expect(
			anomalies.some((a) => a.includes("Task 1") && a.includes("round")),
		).toBe(true);
		expect(anomalies.some((a) => a.includes("unparsed"))).toBe(true);
		expect(
			anomalies.some((a) => a.includes("Task 4") && a.includes("verdict 缺失")),
		).toBe(true);
	});

	it("reports no anomalies for a clean single-round task", () => {
		const events: TraceEvent[] = [
			ev({ event: "implement:start", task: 1, round: 1 }),
			ev({ event: "implement:status", task: 1, round: 1, detail: "DONE" }),
			ev({ event: "task-reviewer:start", phase: "check", task: 1, round: 1 }),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				task: 1,
				round: 1,
				detail: "SPEC=PASS QUALITY=PASS findings=0",
			}),
		];
		expect(collectAnomalies(events)).toEqual([]);
	});

	it("flags failed agent notifications and reviewer invocation errors", () => {
		const events: TraceEvent[] = [
			ev({
				event: "user:prompt",
				detail:
					"<task-notification><status>failed</status><summary>Claude API 529</summary></task-notification>",
			}),
			ev({
				event: "task-reviewer:start",
				phase: "check",
				round: 1,
				detail: "WHOLE_TASK",
			}),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				round: 1,
				status: "ERROR",
				detail: "Claude API 529",
			}),
		];

		const anomalies = collectAnomalies(events);
		expect(
			anomalies.some((item) => item.includes("Agent") && item.includes("529")),
		).toBe(true);
		expect(
			anomalies.some(
				(item) => item.includes("reviewer") && item.includes("ERROR"),
			),
		).toBe(true);
	});

	it("trusts an explicit PASS status even when detail mentions FAIL", () => {
		expect(
			collectAnomalies([
				ev({
					event: "task-reviewer:verdict",
					phase: "check",
					round: 1,
					status: "PASS",
					detail: "SPEC=PASS; previous FAIL has been fixed",
				}),
			]),
		).toEqual([]);
	});
});

describe("buildPathSummary", () => {
	it("shows a historical approval as stale after the reviewed document changes", async () => {
		const projectDir = mkdtempSync(join(tmpdir(), "review-trace-"));
		tempDirs.push(projectDir);
		const taskDir = join(projectDir, ".superharness", "tasks", "07-20-demo");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "prd.md"), "# Checkout\n");
		writeFileSync(join(taskDir, "contract.md"), "# Acceptance\n");
		writeFileSync(join(taskDir, "task.json"), '{"tasks":[]}\n');
		writeFileSync(
			join(taskDir, "trace.jsonl"),
			`${JSON.stringify({
				ts: "2026-07-20T00:00:00Z",
				phase: "plan",
				event: "workflow:start",
				detail: "用户输入: 支持结账",
			})}\n`,
		);
		await runDocumentReview(
			{ projectRoot: projectDir, taskDir, target: "prd", provider: "codex" },
			{
				invokeProvider: async () => ({
					stdout: JSON.stringify({
						verdict: "APPROVED",
						summary: "当前版本完整",
						findings: [],
					}),
					stderr: "",
					exitCode: 0,
					signal: null,
					timedOut: false,
					durationMs: 1,
				}),
			},
		);
		const events = readFileSync(join(taskDir, "trace.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as TraceEvent);
		writeFileSync(join(taskDir, "prd.md"), "# Checkout\n\nChanged.\n");

		const summary = buildTaskPathSummary(taskDir, events);

		expect(summary).toContain("PRD: provider=codex | round=1 | status=STALE");
		expect(summary).not.toContain("status=APPROVED");
	});

	it("renders reviews separately from other events", () => {
		const events: TraceEvent[] = [
			ev({ event: "workflow:start", phase: "plan", detail: "start" }),
			ev({
				event: "review:requested",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 1,
			}),
			ev({
				event: "review:verdict",
				phase: "review",
				target: "prd",
				provider: "codex",
				round: 1,
				verdict: "REVISE",
			}),
			ev({
				event: "review:requested",
				phase: "review",
				target: "plan",
				provider: "claude-code",
				round: 2,
			}),
			ev({
				event: "review:verdict",
				phase: "review",
				target: "plan",
				provider: "claude-code",
				round: 2,
				verdict: "APPROVED",
			}),
		];

		const summary = buildPathSummary(events);

		expect(summary).toContain("对抗审查:");
		expect(summary).toContain("PRD: provider=codex | round=1 | status=REVISE");
		expect(summary).toContain(
			"Plan: provider=claude-code | round=2 | status=APPROVED",
		);
		expect(summary).toContain("其他事件: 1");
	});

	it("renders controller-owned lifecycle transitions", () => {
		const events: TraceEvent[] = [
			ev({ event: "workflow:start", phase: "plan", detail: "start" }),
			ev({
				event: "task:transition",
				phase: "implement",
				detail: "plan -> implement",
				ts: "2026-07-06T09:05:00Z",
			}),
		];

		const summary = buildPathSummary(events);

		expect(summary).toContain("状态转换");
		expect(summary).toContain("plan -> implement");
		expect(summary).toContain("其他事件: 1");
	});

	it("groups events by task and renders user interventions", () => {
		const events: TraceEvent[] = [
			ev({
				event: "implement:start",
				task: 1,
				round: 1,
				ts: "2026-07-06T09:00:00Z",
			}),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				task: 1,
				round: 1,
				detail: "SPEC=PASS QUALITY=PASS findings=0",
				ts: "2026-07-06T09:20:00Z",
			}),
			ev({
				event: "user:prompt",
				detail: "改用锚定形式",
				ts: "2026-07-06T09:10:00Z",
			}),
		];
		const summary = buildPathSummary(events, {
			prdCreatedAt: "2026-07-06T08:00:00Z",
			planEnd: "2026-07-06T08:30:00Z",
		});
		expect(summary).toContain("Task 1");
		expect(summary).toContain("SPEC=PASS QUALITY=PASS");
		expect(summary).toContain("用户干预");
		expect(summary).toContain("改用锚定形式");
		expect(summary).toContain("PRD 固化: 2026-07-06T08:00:00Z");
	});

	it("excludes legacy task notifications from user interventions", () => {
		const summary = buildPathSummary([
			ev({ event: "user:prompt", detail: "用户补充真实需求" }),
			ev({
				event: "user:prompt",
				detail:
					"<task-notification>\n<task-id>agent-7</task-id>\n<output-file>/tmp/result",
			}),
		]);

		expect(summary).toContain("用户干预 (1)");
		expect(summary).toContain("用户补充真实需求");
	});

	it("enriches truncated task notifications from the project trace", () => {
		const projectDir = mkdtempSync(join(tmpdir(), "trace-notification-"));
		tempDirs.push(projectDir);
		const taskDir = join(projectDir, ".superharness", "tasks", "08-03-demo");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "task.json"), '{"tasks":[]}\n');
		const taskEvent = ev({
			event: "user:prompt",
			detail:
				"<task-notification>\n<task-id>agent-7</task-id>\n<output-file>/tmp/result",
		});
		const archiveDir = join(projectDir, ".superharness", "trace.archive");
		mkdirSync(archiveDir);
		writeFileSync(
			join(archiveDir, "processing-history.jsonl"),
			`${JSON.stringify({
				...taskEvent,
				detail:
					"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>Claude API 529</summary></task-notification>",
			})}\n`,
		);

		const summary = buildTaskPathSummary(taskDir, [taskEvent]);
		expect(summary).toContain("Agent 通知: 1 条 | 1 失败");
		expect(summary).toContain("Agent 通知失败");
		expect(summary).toContain("Claude API 529");
	});

	it("enriches normalized task notifications by their independent taskId", () => {
		const projectDir = mkdtempSync(join(tmpdir(), "trace-notification-"));
		tempDirs.push(projectDir);
		const taskDir = join(projectDir, ".superharness", "tasks", "08-03-demo");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "task.json"), '{"tasks":[]}\n');
		const taskEvent = ev({
			event: "agent:notification",
			taskId: "agent-7",
			status: "failed",
			reason: "provider-529",
			detail: "agent-7 failed: truncated",
		});
		writeFileSync(
			join(projectDir, ".superharness", "trace.jsonl"),
			`${JSON.stringify({
				...taskEvent,
				detail: "agent-7 failed: Claude API 529 with restored context",
			})}\n`,
		);

		const summary = buildTaskPathSummary(taskDir, [taskEvent]);
		expect(summary).toContain("Claude API 529 with restored context");
	});

	it("keeps legacy per-item verdicts out of whole-task performance", () => {
		const summary = buildPathSummary([
			ev({
				event: "task-reviewer:start",
				phase: "check",
				round: 1,
				ts: "2026-07-06T09:00:00Z",
			}),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				task: 1,
				round: 1,
				status: "FAIL",
				ts: "2026-07-06T09:05:00Z",
			}),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				round: 1,
				status: "PASS",
				ts: "2026-07-06T09:30:00Z",
			}),
		]);

		expect(summary).toContain("task-reviewer: 30min | 1 次 | 0 失败");
	});

	it("renders reviewer and verification performance separately", () => {
		const summary = buildPathSummary([
			ev({
				event: "task-reviewer:start",
				phase: "check",
				round: 1,
				ts: "2026-07-06T09:00:00Z",
			}),
			ev({
				event: "task-reviewer:verdict",
				phase: "check",
				round: 1,
				status: "PASS",
				ts: "2026-07-06T09:33:00Z",
			}),
			ev({
				event: "verification:start",
				phase: "check",
				round: 1,
				ts: "2026-07-06T09:34:00Z",
			}),
			ev({
				event: "verification:result",
				phase: "check",
				round: 1,
				status: "PASS",
				ts: "2026-07-06T09:36:00Z",
			}),
		]);

		expect(summary).toContain("性能阶段:");
		expect(summary).toContain("task-reviewer: 33min | 1 次 | 0 失败");
		expect(summary).toContain("final verification: 2min | 1 次 | 0 失败");
	});

	it("renders parallel wall time separately from cumulative agent time", () => {
		const summary = buildPathSummary([
			ev({
				event: "implement:start",
				task: 1,
				ts: "2026-07-06T09:00:00Z",
			}),
			ev({
				event: "implement:status",
				detail: "DONE",
				task: 1,
				ts: "2026-07-06T09:20:00Z",
			}),
			ev({
				event: "task-reviewer:start",
				shard_id: "api",
				round: 1,
				ts: "2026-07-06T09:01:00Z",
			}),
			ev({
				event: "task-reviewer:verdict",
				shard_id: "api",
				round: 1,
				status: "PASS",
				ts: "2026-07-06T09:11:00Z",
			}),
			ev({
				event: "verification:result",
				repository: "services/api",
				status: "PASS",
				ts: "2026-07-06T09:21:00Z",
			}),
		]);

		expect(summary).toContain(
			"parallelism: wall 20min | agent 30min | waves 1",
		);
		expect(summary).toContain("fix groups 0 | fix retries 0");
		expect(summary).toContain("final gates services/api=1");
	});

	it("tolerates legacy events without task fields", () => {
		const legacy: TraceEvent[] = [
			ev({
				event: "implement:start",
				detail: "Dispatching implement subagent",
			}),
			ev({
				event: "check:verify",
				phase: "check",
				detail: "all verify commands passed",
			}),
		];
		const summary = buildPathSummary(legacy);
		expect(summary).toContain("其他事件: 2");
		expect(summary).toContain("边界未知");
	});

	it("combines the latest implement status with task.json item state", () => {
		const events: TraceEvent[] = [
			ev({ event: "implement:start", task: 1, detail: "start" }),
			ev({ event: "implement:status", task: 1, detail: "DONE" }),
		];

		const summary = buildPathSummary(events, undefined, [
			{ id: 1, status: "completed", result: "DONE" },
			{ id: 2, status: "blocked", result: "BLOCKED" },
		]);

		expect(summary).toContain(
			"Task 1: 1 轮 | task.json=completed | status=DONE",
		);
		expect(summary).toContain(
			"Task 2: 0 轮 | task.json=blocked | result=BLOCKED",
		);
	});
});
