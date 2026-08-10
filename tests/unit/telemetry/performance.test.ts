import { describe, expect, it } from "vitest";
import { summarizeTaskPerformance } from "../../../src/telemetry/performance.js";

describe("summarizeTaskPerformance", () => {
	it("pairs stage attempts and separates errors from failures", () => {
		const summary = summarizeTaskPerformance([
			{
				ts: "2026-08-03T08:00:00Z",
				event: "task-reviewer:start",
				round: 1,
			},
			{
				ts: "2026-08-03T08:10:00Z",
				event: "task-reviewer:verdict",
				round: 1,
				status: "ERROR",
			},
			{
				ts: "2026-08-03T08:11:00Z",
				event: "task-reviewer:start",
				round: 2,
			},
			{
				ts: "2026-08-03T08:31:00Z",
				event: "task-reviewer:verdict",
				round: 2,
				status: "PASS",
			},
			{
				ts: "2026-08-03T08:32:00Z",
				event: "verification:start",
				round: 1,
			},
		]);

		expect(summary).toEqual({
			reviewer: {
				attempts: 2,
				completed: 2,
				failures: 0,
				errors: 1,
				active_minutes: 30,
				incomplete: 0,
			},
			verification: {
				attempts: 1,
				completed: 0,
				failures: 0,
				errors: 0,
				active_minutes: 0,
				incomplete: 1,
			},
		});
	});

	it("excludes an interrupted idle gap from active minutes", () => {
		const summary = summarizeTaskPerformance([
			{
				ts: "2026-08-03T08:00:00Z",
				event: "task-reviewer:start",
				round: 1,
			},
			{
				ts: "2026-08-03T10:00:00Z",
				event: "task-reviewer:verdict",
				round: 1,
				status: "ERROR",
				durationMs: 0,
			},
			{
				ts: "2026-08-03T10:00:00Z",
				event: "task-reviewer:start",
				round: 2,
			},
			{
				ts: "2026-08-03T10:10:00Z",
				event: "task-reviewer:verdict",
				round: 2,
				status: "PASS",
			},
		]);

		expect(summary.reviewer).toMatchObject({
			attempts: 2,
			completed: 2,
			errors: 1,
			active_minutes: 10,
			incomplete: 0,
		});
	});

	it("reports item wall interval union, wave count, shard retries, and final gates", () => {
		const summary = summarizeTaskPerformance([
			{
				ts: "2026-08-03T08:00:00Z",
				event: "implement:start",
				task: 1,
			},
			{
				ts: "2026-08-03T08:30:00Z",
				event: "implement:status",
				detail: "DONE",
				task: 1,
			},
			{
				ts: "2026-08-03T08:05:00Z",
				event: "implement:start",
				task: 2,
			},
			{
				ts: "2026-08-03T08:20:00Z",
				event: "implement:status",
				detail: "DONE",
				task: 2,
			},
			{
				ts: "2026-08-03T08:01:00Z",
				event: "task-reviewer:start",
				shard_id: "api",
				round: 1,
			},
			{
				ts: "2026-08-03T08:11:00Z",
				event: "task-reviewer:verdict",
				shard_id: "api",
				round: 1,
				status: "ERROR",
			},
			{
				ts: "2026-08-03T08:12:00Z",
				event: "task-reviewer:start",
				shard_id: "api",
				round: 2,
			},
			{
				ts: "2026-08-03T08:22:00Z",
				event: "task-reviewer:verdict",
				shard_id: "api",
				round: 2,
				status: "PASS",
			},
			{
				ts: "2026-08-03T08:35:00Z",
				event: "verification:result",
				repository: "services/api",
				status: "PASS",
			},
			{
				ts: "2026-08-03T08:02:00Z",
				event: "fix-group:start",
				fix_group: "api",
				round: 1,
			},
			{
				ts: "2026-08-03T08:12:00Z",
				event: "fix-group:result",
				fix_group: "api",
				round: 1,
				status: "PASS",
			},
		]);

		expect(summary.parallelism).toEqual({
			wall_minutes: 30,
			agent_minutes: 75,
			waves: 1,
			review_shards: 1,
			shard_retries: 1,
			fix_groups: 1,
			fix_retries: 0,
			final_gates: { "services/api": 1 },
		});
		expect(summary.reviewer.attempts).toBe(0);
		expect(summary.verification.attempts).toBe(0);
	});

	it("counts back-to-back item intervals as two serial waves", () => {
		const summary = summarizeTaskPerformance([
			{ ts: "2026-08-03T08:00:00Z", event: "implement:start", task: 1 },
			{
				ts: "2026-08-03T08:30:00Z",
				event: "implement:status",
				detail: "DONE",
				task: 1,
			},
			// 与前一区间首尾相接：半开语义下没有重叠，是串行第二波。
			{ ts: "2026-08-03T08:30:00Z", event: "implement:start", task: 2 },
			{
				ts: "2026-08-03T08:50:00Z",
				event: "implement:status",
				detail: "DONE",
				task: 2,
			},
		]);
		expect(summary.parallelism).toMatchObject({
			wall_minutes: 50,
			waves: 2,
		});
	});

	it("uses the union of overlapping review shards as wall time without a batch", () => {
		const summary = summarizeTaskPerformance([
			{
				ts: "2026-08-03T08:00:00Z",
				event: "task-reviewer:start",
				shard_id: "api",
				round: 1,
			},
			{
				ts: "2026-08-03T08:05:00Z",
				event: "task-reviewer:start",
				shard_id: "web",
				round: 1,
			},
			{
				ts: "2026-08-03T08:15:00Z",
				event: "task-reviewer:verdict",
				shard_id: "api",
				round: 1,
				status: "PASS",
			},
			{
				ts: "2026-08-03T08:20:00Z",
				event: "task-reviewer:verdict",
				shard_id: "web",
				round: 1,
				status: "PASS",
			},
		]);
		expect(summary.parallelism).toMatchObject({
			wall_minutes: 20,
			agent_minutes: 30,
			review_shards: 2,
		});
	});
});
