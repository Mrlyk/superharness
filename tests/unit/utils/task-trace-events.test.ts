import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
	recordTaskE2eTrace,
	recordTaskPerformanceTrace,
	startTaskTrace,
} from "../../../src/utils/task-trace-events.js";

const tempDirs: string[] = [];

function makeTask(taskId: string, task: Record<string, unknown>): string {
	const projectDir = mkdtempSync(join(tmpdir(), "sh-task-trace-"));
	tempDirs.push(projectDir);
	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(taskDir, "task.json"),
		`${JSON.stringify(task, null, 2)}\n`,
	);
	return projectDir;
}

function readTrace(projectDir: string, taskId: string) {
	return readFileSync(
		join(projectDir, ".superharness", "tasks", taskId, "trace.jsonl"),
		"utf-8",
	)
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("records workflow starts from full and lite task metadata", () => {
	const fullId = "07-30-full";
	const fullProject = makeTask(fullId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	const liteId = "07-30-lite";
	const liteProject = makeTask(liteId, {
		profile: "lite",
		phase: "implement",
		status: "in_progress",
	});

	expect(startTaskTrace(fullProject, fullId, "add controlled traces")).toEqual({
		changed: true,
		event: "workflow:start",
		detail: "用户输入: add controlled traces",
	});
	expect(readTrace(fullProject, fullId)).toEqual([
		{
			ts: expect.any(String),
			phase: "plan",
			event: "workflow:start",
			detail: "用户输入: add controlled traces",
		},
	]);

	expect(startTaskTrace(liteProject, liteId, "ship lite flow")).toEqual({
		changed: true,
		event: "workflow:start",
		detail: "用户输入: ship lite flow",
	});
	expect(readTrace(liteProject, liteId)).toEqual([
		{
			ts: expect.any(String),
			phase: "implement",
			event: "workflow:start",
			detail: "用户输入: ship lite flow",
			profile: "lite",
		},
	]);
});

it("records structured review and final-gate observations with shard scope", () => {
	const taskId = "08-03-observations";
	const projectDir = makeTask(taskId, {
		profile: "full",
		phase: "check",
		status: "review",
	});

	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "review-start",
		detail: "review shard",
		shardId: "api",
		repository: "services/api",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "review-pass",
		shardId: "api",
		repository: "services/api",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "verification-start",
		repository: "services/api",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "verification-pass",
		repository: "services/api",
	});

	expect(readTrace(projectDir, taskId)).toEqual([
		expect.objectContaining({
			event: "task-reviewer:start",
			shard_id: "api",
			repository: "services/api",
		}),
		expect.objectContaining({
			event: "task-reviewer:verdict",
			shard_id: "api",
			repository: "services/api",
		}),
		expect.objectContaining({
			event: "verification:start",
			repository: "services/api",
		}),
		expect.objectContaining({
			event: "verification:result",
			repository: "services/api",
		}),
	]);
});

it("pairs concurrent shard and fix-group observations by their structured scope", () => {
	const reviewId = "08-03-concurrent-review";
	const reviewProject = makeTask(reviewId, {
		phase: "check",
		status: "review",
	});
	for (const shardId of ["api", "web"]) {
		recordTaskPerformanceTrace(reviewProject, reviewId, {
			observation: "review-start",
			shardId,
		});
	}
	for (const shardId of ["web", "api"]) {
		recordTaskPerformanceTrace(reviewProject, reviewId, {
			observation: "review-pass",
			shardId,
		});
	}
	const reviewEvents = readTrace(reviewProject, reviewId);
	expect(reviewEvents).toHaveLength(4);
	expect(reviewEvents.filter((event) => event.status === "ERROR")).toHaveLength(
		0,
	);
	expect(
		reviewEvents
			.filter((event) => event.event === "task-reviewer:verdict")
			.map((event) => event.round),
	).toEqual([1, 1]);

	const fixId = "08-03-concurrent-fix";
	const fixProject = makeTask(fixId, {
		phase: "implement",
		status: "in_progress",
	});
	for (const fixGroup of ["one", "two"]) {
		recordTaskPerformanceTrace(fixProject, fixId, {
			observation: "fix-start",
			fixGroup,
		});
	}
	for (const fixGroup of ["two", "one"]) {
		recordTaskPerformanceTrace(fixProject, fixId, {
			observation: "fix-pass",
			fixGroup,
		});
	}
	const fixEvents = readTrace(fixProject, fixId);
	expect(fixEvents).toHaveLength(4);
	expect(fixEvents.filter((event) => event.status === "ERROR")).toHaveLength(0);
	expect(
		fixEvents
			.filter((event) => event.event === "fix-group:result")
			.map((event) => event.fix_group),
	).toEqual(["two", "one"]);
});

it("keeps identical workflow starts idempotent", () => {
	const taskId = "07-30-demo";
	const projectDir = makeTask(taskId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	startTaskTrace(projectDir, taskId, "controlled traces");
	const tracePath = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"trace.jsonl",
	);
	const before = readFileSync(tracePath, "utf-8");

	expect(startTaskTrace(projectDir, taskId, " controlled traces ")).toEqual({
		changed: false,
		event: "workflow:start",
		detail: "用户输入: controlled traces",
	});
	expect(readFileSync(tracePath, "utf-8")).toBe(before);
});

it("rejects conflicting or invalid workflow starts without changing trace", () => {
	const taskId = "07-30-demo";
	const projectDir = makeTask(taskId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	startTaskTrace(projectDir, taskId, "first requirement");
	const tracePath = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"trace.jsonl",
	);
	const before = readFileSync(tracePath, "utf-8");

	expect(() =>
		startTaskTrace(projectDir, taskId, "different requirement"),
	).toThrow(/conflicting workflow:start/i);
	expect(readFileSync(tracePath, "utf-8")).toBe(before);
	expect(() => startTaskTrace(projectDir, taskId, "   ")).toThrow(
		/--requirement/,
	);
	expect(() => startTaskTrace(projectDir, "../escape", "requirement")).toThrow(
		/invalid task id/i,
	);
	expect(readFileSync(tracePath, "utf-8")).toBe(before);

	const invalidId = "07-30-invalid";
	const invalidProject = makeTask(invalidId, {
		profile: "full",
		phase: "implement",
		status: "in_progress",
	});
	const invalidTracePath = join(
		invalidProject,
		".superharness",
		"tasks",
		invalidId,
		"trace.jsonl",
	);
	expect(() =>
		startTaskTrace(invalidProject, invalidId, "late requirement"),
	).toThrow(/plan\/planning/i);
	expect(existsSync(invalidTracePath)).toBe(false);
});

it("records direct E2E outcomes and the legal passed to skipped flow", () => {
	const passedId = "07-30-passed";
	const passedProject = makeTask(passedId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	startTaskTrace(passedProject, passedId, "UI change");

	expect(
		recordTaskE2eTrace(passedProject, passedId, {
			outcome: "passed",
			detail: "checkout button updates the DOM",
		}),
	).toEqual({
		changed: true,
		event: "e2e:gate-passed",
		detail: "checkout button updates the DOM",
	});
	expect(
		recordTaskE2eTrace(passedProject, passedId, {
			outcome: "skipped",
			detail: "用户在 Execution Handoff 选择不生成 E2E 用例",
		}),
	).toEqual({
		changed: true,
		event: "e2e:skipped",
		detail: "用户在 Execution Handoff 选择不生成 E2E 用例",
	});
	expect(readTrace(passedProject, passedId).slice(1)).toEqual([
		{
			ts: expect.any(String),
			phase: "plan",
			event: "e2e:gate-passed",
			detail: "checkout button updates the DOM",
		},
		{
			ts: expect.any(String),
			phase: "plan",
			event: "e2e:skipped",
			detail: "用户在 Execution Handoff 选择不生成 E2E 用例",
		},
	]);

	const skippedId = "07-30-skipped";
	const skippedProject = makeTask(skippedId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	expect(
		recordTaskE2eTrace(skippedProject, skippedId, {
			outcome: "skipped",
			detail: "project has no UI",
		}),
	).toMatchObject({ changed: true, event: "e2e:skipped" });
});

it("keeps identical E2E outcomes idempotent", () => {
	const taskId = "07-30-demo";
	const projectDir = makeTask(taskId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	recordTaskE2eTrace(projectDir, taskId, {
		outcome: "passed",
		detail: "rendered confirmation",
	});
	const tracePath = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"trace.jsonl",
	);
	const before = readFileSync(tracePath, "utf-8");

	expect(
		recordTaskE2eTrace(projectDir, taskId, {
			outcome: "passed",
			detail: " rendered confirmation ",
		}),
	).toEqual({
		changed: false,
		event: "e2e:gate-passed",
		detail: "rendered confirmation",
	});
	expect(readFileSync(tracePath, "utf-8")).toBe(before);
});

it("rejects conflicting E2E history and invalid task contexts", () => {
	const taskId = "07-30-skipped";
	const projectDir = makeTask(taskId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	recordTaskE2eTrace(projectDir, taskId, {
		outcome: "skipped",
		detail: "project has no UI",
	});
	const tracePath = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"trace.jsonl",
	);
	const before = readFileSync(tracePath, "utf-8");

	expect(() =>
		recordTaskE2eTrace(projectDir, taskId, {
			outcome: "passed",
			detail: "late UI criterion",
		}),
	).toThrow(/after skipped/i);
	expect(() =>
		recordTaskE2eTrace(projectDir, taskId, {
			outcome: "skipped",
			detail: "different reason",
		}),
	).toThrow(/conflicting/i);
	expect(readFileSync(tracePath, "utf-8")).toBe(before);

	const liteId = "07-30-lite";
	const liteProject = makeTask(liteId, {
		profile: "lite",
		phase: "implement",
		status: "in_progress",
	});
	const liteTracePath = join(
		liteProject,
		".superharness",
		"tasks",
		liteId,
		"trace.jsonl",
	);
	expect(() =>
		recordTaskE2eTrace(liteProject, liteId, {
			outcome: "skipped",
			detail: "not applicable",
		}),
	).toThrow(/Full task/i);
	expect(existsSync(liteTracePath)).toBe(false);

	const brokenId = "07-30-broken";
	const brokenProject = makeTask(brokenId, {
		profile: "full",
		phase: "plan",
		status: "planning",
	});
	const brokenTracePath = join(
		brokenProject,
		".superharness",
		"tasks",
		brokenId,
		"trace.jsonl",
	);
	writeFileSync(brokenTracePath, "{broken json\n");
	expect(() =>
		recordTaskE2eTrace(brokenProject, brokenId, {
			outcome: "skipped",
			detail: "project has no UI",
		}),
	).toThrow(/invalid task trace/i);
	expect(readFileSync(brokenTracePath, "utf-8")).toBe("{broken json\n");
});

it("records reviewer retries and final verification spans", () => {
	const taskId = "08-03-performance";
	const projectDir = makeTask(taskId, {
		profile: "full",
		phase: "check",
		status: "review",
	});

	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "review-start",
		detail: "WHOLE_TASK",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "review-error",
		detail: "Claude API 529",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "review-start",
		detail: "WHOLE_TASK",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "review-pass",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "verification-start",
		detail: "full",
	});
	recordTaskPerformanceTrace(projectDir, taskId, {
		observation: "verification-pass",
	});

	expect(readTrace(projectDir, taskId)).toEqual([
		expect.objectContaining({
			event: "task-reviewer:start",
			round: 1,
			detail: "WHOLE_TASK",
		}),
		expect.objectContaining({
			event: "task-reviewer:verdict",
			round: 1,
			status: "ERROR",
			detail: "Claude API 529",
		}),
		expect.objectContaining({
			event: "task-reviewer:start",
			round: 2,
		}),
		expect.objectContaining({
			event: "task-reviewer:verdict",
			round: 2,
			status: "PASS",
		}),
		expect.objectContaining({
			event: "verification:start",
			round: 1,
		}),
		expect.objectContaining({
			event: "verification:result",
			round: 1,
			status: "PASS",
		}),
	]);
});

it("closes an interrupted attempt before retrying and keeps terminal observations idempotent", () => {
	const taskId = "08-03-idempotent";
	const projectDir = makeTask(taskId, {
		phase: "check",
		status: "review",
	});

	expect(
		recordTaskPerformanceTrace(projectDir, taskId, {
			observation: "review-start",
		}),
	).toMatchObject({ changed: true, event: "task-reviewer:start" });
	expect(
		recordTaskPerformanceTrace(projectDir, taskId, {
			observation: "review-start",
		}),
	).toMatchObject({ changed: true, event: "task-reviewer:start" });
	expect(
		recordTaskPerformanceTrace(projectDir, taskId, {
			observation: "review-pass",
		}),
	).toMatchObject({ changed: true, event: "task-reviewer:verdict" });
	expect(
		recordTaskPerformanceTrace(projectDir, taskId, {
			observation: "review-pass",
		}),
	).toMatchObject({ changed: false, event: "task-reviewer:verdict" });
	expect(readTrace(projectDir, taskId)).toEqual([
		expect.objectContaining({
			event: "task-reviewer:start",
			round: 1,
		}),
		expect.objectContaining({
			event: "task-reviewer:verdict",
			round: 1,
			status: "ERROR",
			reason: "interrupted",
			durationMs: 0,
		}),
		expect.objectContaining({
			event: "task-reviewer:start",
			round: 2,
		}),
		expect.objectContaining({
			event: "task-reviewer:verdict",
			round: 2,
			status: "PASS",
		}),
	]);
	expect(() =>
		recordTaskPerformanceTrace(projectDir, taskId, {
			observation: "review-finish" as never,
		}),
	).toThrow(/invalid performance observation/i);
});
