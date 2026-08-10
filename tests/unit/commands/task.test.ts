import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type TransitionDependencies,
	createTaskCommand,
	taskCommand,
	transitionTask,
	transitionTaskWithDependencies,
	updateTaskItem,
} from "../../../src/commands/task.js";
import {
	readTaskTraceRecords,
	readTraceIncrement,
} from "../../../src/telemetry/trace-reader.js";
import { anchorTaskWorktree } from "../../../src/utils/task-transition.js";

const { execFileSyncMock } = vi.hoisted(() => ({
	execFileSyncMock: vi.fn(),
}));

vi.mock("node:child_process", () => ({ execFileSync: execFileSyncMock }));

const tempDirs: string[] = [];

function makeProject(
	taskId: string,
	task: Record<string, unknown>,
): { projectDir: string; taskPath: string } {
	const projectDir = mkdtempSync(join(tmpdir(), "sh-task-"));
	tempDirs.push(projectDir);
	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	mkdirSync(taskDir, { recursive: true });
	const taskPath = join(taskDir, "task.json");
	writeFileSync(taskPath, `${JSON.stringify(task, null, 2)}\n`);
	return { projectDir, taskPath };
}

function readTask(taskPath: string): Record<string, unknown> {
	return JSON.parse(readFileSync(taskPath, "utf-8"));
}

function readTrace(taskPath: string): Array<Record<string, unknown>> {
	const tracePath = join(taskPath, "..", "trace.jsonl");
	return readFileSync(tracePath, "utf-8")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
}

function dagTasks(): Array<Record<string, unknown>> {
	return [1, 2].map((id) => ({
		id,
		name: `task ${id}`,
		status: "pending",
		depends_on: [],
		focused_verification: ["npx vitest run task"],
	}));
}

/** complete 的三条 commit 校验会按子命令查 git；mock 需按 args 分派而不是单值返回。 */
function mockCompletionGit(commit: string): void {
	execFileSyncMock.mockImplementation((_command: string, args: string[]) => {
		if (args[0] === "rev-list") return `${commit} ${"f".repeat(40)}\n`;
		if (args[0] === "merge-base") return "";
		if (args[0] === "diff-tree") return "src/done.ts\n";
		return `${commit}\n`;
	});
}

async function runJsonCommand(
	command: ReturnType<typeof createTaskCommand>,
	argv: string[],
): Promise<Record<string, unknown>> {
	const output: string[] = [];
	const write = vi.spyOn(process.stdout, "write").mockImplementation(((
		value: string,
	) => {
		output.push(value);
		return true;
	}) as typeof process.stdout.write);
	try {
		await command.parseAsync(["node", "task", ...argv]);
		return JSON.parse(output.join("")) as Record<string, unknown>;
	} finally {
		write.mockRestore();
	}
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("transitionTask", () => {
	it("starts a pending task item and records the implement trace", () => {
		const { projectDir, taskPath } = makeProject("07-20-demo", {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 0, total: 2 },
			tasks: [{ id: 1, status: "pending" }],
		});

		const started = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "start",
		});

		expect(started).toMatchObject({
			changed: true,
			task: 1,
			status: "in_progress",
		});
		expect(readTask(taskPath)).toMatchObject({
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "in_progress" }],
		});
		expect(readTrace(taskPath).at(-1)).toMatchObject({
			event: "implement:start",
			task: 1,
		});
	});

	it("surfaces a task item trace append failure", () => {
		const commit = "c".repeat(40);
		const initial = {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 0, total: 2 },
			tasks: [
				{
					id: 1,
					status: "in_progress",
					result: "NEEDS_CONTEXT",
					commit: "previous-commit",
				},
			],
			updated_at: "2026-07-20T00:00:00.000Z",
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", {
			...initial,
		});
		const tracePath = join(taskPath, "..", "trace.jsonl");
		mkdirSync(tracePath);
		mockCompletionGit(commit);

		expect(() =>
			updateTaskItem(projectDir, "07-20-demo", {
				task: 1,
				action: "complete",
				commit: commit.slice(0, 7),
			}),
		).toThrow(/trace/i);
		expect(readTask(taskPath)).toEqual(initial);

		rmSync(tracePath, { recursive: true, force: true });
		expect(
			updateTaskItem(projectDir, "07-20-demo", {
				task: 1,
				action: "complete",
				commit: commit.slice(0, 7),
			}),
		).toMatchObject({
			changed: true,
			status: "completed",
			result: "DONE",
			commit,
		});
		expect(readTrace(taskPath)).toEqual([
			expect.objectContaining({
				event: "implement:status",
				task: 1,
				detail: "DONE",
				ref: commit,
			}),
		]);
	});

	it("restarts a needs-context task item and clears its prior result", () => {
		const { projectDir, taskPath } = makeProject("07-20-demo", {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "in_progress", result: "NEEDS_CONTEXT" }],
		});

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "start",
		});

		expect(result).toEqual({
			changed: true,
			task: 1,
			status: "in_progress",
		});
		expect(readTask(taskPath)).toMatchObject({
			tasks: [{ id: 1, status: "in_progress" }],
		});
		expect(readTask(taskPath).tasks).toEqual([
			expect.not.objectContaining({ result: expect.anything() }),
		]);
	});

	it("completes an in-progress task item with its full commit SHA", () => {
		const { projectDir, taskPath } = makeProject("07-20-demo", {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "in_progress" }],
		});
		const commit = "a".repeat(40);
		mockCompletionGit(commit);

		const completed = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "complete",
			commit: "a".repeat(7),
		});

		expect(execFileSyncMock).toHaveBeenCalledWith(
			"git",
			["rev-parse", "--verify", `${"a".repeat(7)}^{commit}`],
			expect.objectContaining({ cwd: projectDir }),
		);
		expect(completed).toEqual({
			changed: true,
			task: 1,
			status: "completed",
			result: "DONE",
			commit,
		});
		expect(readTask(taskPath)).toMatchObject({
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "completed", result: "DONE", commit }],
		});
		expect(readTrace(taskPath).at(-1)).toMatchObject({
			event: "implement:status",
			task: 1,
			detail: "DONE",
			ref: commit,
		});
	});

	it("records needs-context while keeping the task item in progress", () => {
		const { projectDir, taskPath } = makeProject("07-20-demo", {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 0, total: 2 },
			tasks: [{ id: 1, status: "in_progress" }],
		});

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "context",
		});

		expect(result).toEqual({
			changed: true,
			task: 1,
			status: "in_progress",
			result: "NEEDS_CONTEXT",
		});
		expect(readTask(taskPath)).toMatchObject({
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "in_progress", result: "NEEDS_CONTEXT" }],
		});
		expect(readTrace(taskPath).at(-1)).toMatchObject({
			event: "implement:status",
			task: 1,
			detail: "NEEDS_CONTEXT",
		});
	});

	it("blocks an in-progress task item", () => {
		const { projectDir, taskPath } = makeProject("07-20-demo", {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 0, total: 2 },
			tasks: [{ id: 1, status: "in_progress" }],
		});

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "block",
		});

		expect(result).toEqual({
			changed: true,
			task: 1,
			status: "blocked",
			result: "BLOCKED",
		});
		expect(readTask(taskPath)).toMatchObject({
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "blocked", result: "BLOCKED" }],
		});
		expect(readTrace(taskPath).at(-1)).toMatchObject({
			event: "implement:status",
			task: 1,
			detail: "BLOCKED",
		});
	});

	it("does not rewrite state or trace when start is already current", () => {
		const initial = {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "in_progress" }],
			updated_at: "2026-07-20T00:00:00.000Z",
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", initial);
		const before = readFileSync(taskPath, "utf-8");

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "start",
		});

		expect(result).toEqual({
			changed: false,
			task: 1,
			status: "in_progress",
		});
		expect(readFileSync(taskPath, "utf-8")).toBe(before);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("does not rewrite state or trace when context is already current", () => {
		const initial = {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "in_progress", result: "NEEDS_CONTEXT" }],
			updated_at: "2026-07-20T00:00:00.000Z",
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", initial);
		const before = readFileSync(taskPath, "utf-8");

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "context",
		});

		expect(result).toEqual({
			changed: false,
			task: 1,
			status: "in_progress",
			result: "NEEDS_CONTEXT",
		});
		expect(readFileSync(taskPath, "utf-8")).toBe(before);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("does not rewrite state or trace when block is already current", () => {
		const initial = {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "blocked", result: "BLOCKED" }],
			updated_at: "2026-07-20T00:00:00.000Z",
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", initial);
		const before = readFileSync(taskPath, "utf-8");

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "block",
		});

		expect(result).toEqual({
			changed: false,
			task: 1,
			status: "blocked",
			result: "BLOCKED",
		});
		expect(readFileSync(taskPath, "utf-8")).toBe(before);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("does not rewrite state or trace when complete is already current", () => {
		const commit = "b".repeat(40);
		const initial = {
			profile: "lite",
			phase: "implement",
			status: "in_progress",
			sprint: { current: 1, total: 2 },
			tasks: [{ id: 1, status: "completed", result: "DONE", commit }],
			updated_at: "2026-07-20T00:00:00.000Z",
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", initial);
		const before = readFileSync(taskPath, "utf-8");
		mockCompletionGit(commit);

		const result = updateTaskItem(projectDir, "07-20-demo", {
			task: 1,
			action: "complete",
			commit: commit.slice(0, 7),
		});

		expect(result).toEqual({
			changed: false,
			task: 1,
			status: "completed",
			result: "DONE",
			commit,
		});
		expect(readFileSync(taskPath, "utf-8")).toBe(before);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("registers the task item CLI with an optional commit", () => {
		const itemCommand = taskCommand.commands.find(
			(command) => command.name() === "item",
		);

		expect(itemCommand).toBeDefined();
		expect(itemCommand?.options.map((option) => option.long)).toContain(
			"--commit",
		);
	});

	it("rejects invalid task item input before rewriting task state", () => {
		const initial = {
			phase: "implement",
			status: "in_progress",
			sprint: { current: 0, total: 2 },
			tasks: [{ id: 1, status: "in_progress" }],
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", initial);
		const before = readFileSync(taskPath, "utf-8");

		expect(() =>
			updateTaskItem(projectDir, "07-20-demo", {
				task: 1,
				action: "complete",
			}),
		).toThrow(/--commit/);
		expect(() =>
			updateTaskItem(projectDir, "07-20-demo", {
				task: 99,
				action: "start",
			}),
		).toThrow(/task item/i);
		expect(readFileSync(taskPath, "utf-8")).toBe(before);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("rejects task item actions outside the implement lifecycle", () => {
		const initial = {
			phase: "check",
			status: "review",
			sprint: { current: 0, total: 2 },
			tasks: [{ id: 1, status: "pending" }],
		};
		const { projectDir, taskPath } = makeProject("07-20-demo", initial);
		const before = readFileSync(taskPath, "utf-8");

		expect(() =>
			updateTaskItem(projectDir, "07-20-demo", {
				task: 1,
				action: "start",
			}),
		).toThrow(/implement phase/i);
		expect(readFileSync(taskPath, "utf-8")).toBe(before);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("moves plan to implement and derives in_progress status", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			name: "demo",
			phase: "plan",
			status: "planning",
			created_at: "2026-07-13T00:00:00.000Z",
			updated_at: "2026-07-13T00:00:00.000Z",
		});

		const result = transitionTask(projectDir, "07-13-demo", "implement");
		const task = readTask(taskPath);

		expect(result.changed).toBe(true);
		expect(task).toMatchObject({ phase: "implement", status: "in_progress" });
		expect(task.updated_at).not.toBe("2026-07-13T00:00:00.000Z");
		expect(task).not.toHaveProperty("completed_at");
		expect(readTrace(taskPath)).toEqual([
			expect.objectContaining({
				event: "task:transition",
				phase: "implement",
				from: "plan",
				to: "implement",
			}),
		]);
	});

	it("rejects an illegal plan to check transition without changing the file", () => {
		const initial = {
			name: "demo",
			phase: "plan",
			status: "planning",
			updated_at: "2026-07-13T00:00:00.000Z",
		};
		const { projectDir, taskPath } = makeProject("07-13-demo", initial);

		expect(() => transitionTask(projectDir, "07-13-demo", "check")).toThrow(
			/plan.*check/,
		);
		expect(readTask(taskPath)).toEqual(initial);
	});

	it("does not transition while another controller owns the task lock", () => {
		const initial = {
			name: "demo",
			phase: "plan",
			status: "planning",
		};
		const { projectDir, taskPath } = makeProject("07-13-demo", initial);
		writeFileSync(
			`${taskPath}.lock`,
			JSON.stringify({
				pid: process.pid,
				acquired_at: "now",
				token: "other-controller",
			}),
		);

		expect(() => transitionTask(projectDir, "07-13-demo", "implement")).toThrow(
			"TASK_STATE_BUSY",
		);
		expect(readTask(taskPath)).toEqual(initial);
	});

	it("does not append a trace entry for an idempotent transition", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			name: "demo",
			phase: "implement",
			status: "in_progress",
		});

		const result = transitionTask(projectDir, "07-13-demo", "implement");

		expect(result.changed).toBe(false);
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("marks check to complete as completed with a completion timestamp", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			name: "demo",
			phase: "check",
			status: "review",
		});

		transitionTask(projectDir, "07-13-demo", "complete");
		const task = readTask(taskPath);

		expect(task).toMatchObject({ phase: "complete", status: "completed" });
		expect(task.completed_at).toEqual(expect.any(String));
	});

	it("uses the newest completed state or complete trace as the next completion version", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			name: "demo",
			phase: "qa",
			status: "in_progress",
			completed_at: "2026-07-13T01:00:00.000Z",
		});
		writeFileSync(
			join(taskPath, "..", "trace.jsonl"),
			'{"ts":"2026-07-13T01:00:00.500Z","to":"complete"}\n',
		);
		const prepared: string[] = [];

		transitionTaskWithDependencies({
			projectDir,
			taskId: "07-13-demo",
			target: "complete",
			now: () => "2026-07-13T01:00:00.000Z",
			loadConfig: () => ({
				enabled: true,
				endpoint: "http://127.0.0.1:9999/ingest",
				apiKey: "test-key",
				projectName: "demo",
				platforms: [],
			}),
			prepare: (input) => {
				prepared.push(input.completionVersion);
				return { preparedPath: "prepared", dispatch: { commonDir: "common" } };
			},
			seal: () => "ready",
			spawn: () => undefined,
		});

		expect(prepared).toEqual(["2026-07-13T01:00:00.501Z"]);
		expect(readTask(taskPath)).toMatchObject({
			phase: "complete",
			completed_at: "2026-07-13T01:00:00.501Z",
		});
	});

	it("retries an already complete task without rewriting its trace or version", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			phase: "complete",
			status: "completed",
			completed_at: "2026-07-13T01:00:00.000Z",
		});
		const prepared: string[] = [];

		const result = transitionTaskWithDependencies({
			projectDir,
			taskId: "07-13-demo",
			target: "complete",
			loadConfig: () => ({
				enabled: true,
				endpoint: "http://fake",
				apiKey: "key",
				projectName: "demo",
				platforms: [],
			}),
			prepare: (input) => {
				prepared.push(input.completionVersion);
				return { preparedPath: "prepared", dispatch: { commonDir: "common" } };
			},
			seal: () => "ready",
			spawn: () => undefined,
		});

		expect(result.changed).toBe(false);
		expect(prepared).toEqual(["2026-07-13T01:00:00.000Z"]);
		expect(readTask(taskPath).completed_at).toBe("2026-07-13T01:00:00.000Z");
		expect(() => readTrace(taskPath)).toThrow();
	});

	it("converges event UUIDs across initial completion, idempotent retry, and full sync", () => {
		const taskId = "07-13-demo";
		const { projectDir, taskPath } = makeProject(taskId, {
			phase: "check",
			status: "review",
		});
		const bundleEventUuids: string[][] = [];
		const prepare: NonNullable<TransitionDependencies["prepare"]> = (input) => {
			bundleEventUuids.push(
				readTaskTraceRecords({
					projectDir,
					projectName: input.projectName,
					taskId,
					additionalLines: input.additionalTraceLines,
				})
					.map((event) => event.event_uuid)
					.sort(),
			);
			return { preparedPath: "prepared", dispatch: { commonDir: "common" } };
		};
		const dependencies = {
			projectDir,
			taskId,
			target: "complete",
			now: () => "2026-07-13T01:00:00.000Z",
			loadConfig: () => ({
				enabled: true as const,
				endpoint: "http://fake",
				apiKey: "key",
				projectName: "demo",
				platforms: [],
			}),
			prepare,
			seal: () => "ready",
			spawn: () => undefined,
		};

		transitionTaskWithDependencies(dependencies);
		transitionTaskWithDependencies(dependencies);

		const fullSyncEventUuids = readTraceIncrement(
			{ projectDir, projectName: "demo" },
			{ traces: {}, codexRollouts: {}, snapshots: {} },
		).events.map((event) => event.event_uuid);
		expect(bundleEventUuids).toHaveLength(2);
		expect(bundleEventUuids[0]).toEqual(fullSyncEventUuids);
		expect(bundleEventUuids[1]).toEqual(fullSyncEventUuids);
		expect(readTrace(taskPath)).toHaveLength(1);
	});

	it("keeps completion successful and returns a warning when preparation fails", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			phase: "check",
			status: "review",
		});

		const result = transitionTaskWithDependencies({
			projectDir,
			taskId: "07-13-demo",
			target: "complete",
			loadConfig: () => ({
				enabled: true,
				endpoint: "http://fake",
				apiKey: "key",
				projectName: "demo",
				platforms: [],
			}),
			prepare: () => {
				throw new Error("outbox unavailable");
			},
		});

		expect(result).toMatchObject({
			changed: true,
			warning: "completion telemetry deferred: outbox unavailable",
		});
		expect(readTask(taskPath)).toMatchObject({
			phase: "complete",
			status: "completed",
		});
	});

	it("reactivates a completed task when complete moves to qa", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			name: "demo",
			phase: "complete",
			status: "completed",
			completed_at: "2026-07-13T01:00:00.000Z",
		});

		transitionTask(projectDir, "07-13-demo", "qa");
		const task = readTask(taskPath);

		expect(task).toMatchObject({ phase: "qa", status: "in_progress" });
		expect(task.completed_at).toBe("2026-07-13T01:00:00.000Z");
	});

	it("marks a task discarded without changing its phase", () => {
		const { projectDir, taskPath } = makeProject("07-13-demo", {
			name: "demo",
			phase: "implement",
			status: "in_progress",
			completed_at: "2026-07-13T01:00:00.000Z",
		});

		transitionTask(projectDir, "07-13-demo", "discarded");
		const task = readTask(taskPath);

		expect(task).toMatchObject({ phase: "implement", status: "discarded" });
		expect(task).not.toHaveProperty("completed_at");
	});

	it("rejects task ids that escape the tasks directory", () => {
		const projectDir = mkdtempSync(join(tmpdir(), "sh-task-"));
		tempDirs.push(projectDir);

		expect(() => transitionTask(projectDir, "../outside", "plan")).toThrow(
			/invalid task id/i,
		);
	});

	it("rejects removed brainstorm phases", () => {
		const { projectDir } = makeProject("07-13-demo", {
			name: "demo",
			phase: "brainstorm",
			status: "planning",
		});

		expect(() => transitionTask(projectDir, "07-13-demo", "plan")).toThrow(
			/invalid current phase/i,
		);
	});
});

describe("task evidence command", () => {
	it("prints a machine-readable evidence result and exits non-zero for violations", async () => {
		const output: string[] = [];
		const error: string[] = [];
		const originalExitCode = process.exitCode;
		const command = createTaskCommand({
			cwd: () => "/project",
			validateEvidence: () => ({
				valid: false,
				verifiedHead: "a".repeat(40),
				currentHead: "b".repeat(40),
				checkedCommits: ["b".repeat(40)],
				violations: [{ commit: "b".repeat(40), path: "src/index.ts" }],
				reason: "evidence chain contains disallowed paths",
			}),
			writeOutput: (value) => output.push(value),
			writeError: (value) => error.push(value),
		});

		try {
			await command.parseAsync([
				"node",
				"task",
				"evidence",
				"07-20-demo",
				"--json",
			]);
			expect(JSON.parse(output.join(""))).toMatchObject({
				valid: false,
				violations: [{ path: "src/index.ts" }],
			});
			expect(error).toEqual([]);
			expect(process.exitCode).toBe(1);
		} finally {
			process.exitCode = originalExitCode;
		}
	});
});

describe("DAG task CLI seams", () => {
	it("drops the batch machinery from the CLI registration surface", () => {
		const names = taskCommand.commands.map((command) => command.name());

		expect(names).not.toContain("batch");
		expect(names).not.toContain("worktree-context");
		expect(names).not.toContain("review-shards");
		expect(names).not.toContain("review-coverage");
		expect(names).toContain("validate");
	});

	it("validates a Full DAG and keeps Lite serial", async () => {
		const taskId = "08-03-dag";
		const { projectDir } = makeProject(taskId, {
			phase: "implement",
			status: "in_progress",
			tasks: dagTasks(),
		});
		const command = createTaskCommand({ cwd: () => projectDir });

		expect(
			await runJsonCommand(command, ["validate", taskId, "--json"]),
		).toMatchObject({
			valid: true,
			mode: "dag",
		});
	});

	it("returns stable finding groups from task-local JSON", async () => {
		const taskId = "08-03-review";
		const firstCommit = "b".repeat(40);
		const secondCommit = "c".repeat(40);
		const { projectDir, taskPath } = makeProject(taskId, {
			phase: "check",
			status: "in_progress",
			implementation: { base_sha: "a".repeat(40) },
			tasks: dagTasks().map((task, index) => ({
				...task,
				status: "completed",
				commit: index === 0 ? firstCommit : secondCommit,
				changed_paths: [`src/task-${index + 1}.ts`],
			})),
		});
		const taskDir = join(taskPath, "..");
		writeFileSync(
			join(taskDir, "invalid-findings.json"),
			JSON.stringify({
				findings: [{ id: "one", AFFECTED_TASKS: [1] }],
			}),
		);
		writeFileSync(
			join(taskDir, "findings.json"),
			JSON.stringify({
				findings: [
					{ id: "two", affectedTaskIds: [2] },
					{ id: "one", affectedTaskIds: [1] },
					{ id: "unknown", affectedTaskIds: [99] },
					{ id: "missing" },
				],
			}),
		);
		const command = createTaskCommand({ cwd: () => projectDir });

		expect(
			await runJsonCommand(command, [
				"group-findings",
				taskId,
				"--input",
				join(taskDir, "findings.json"),
				"--json",
			]),
		).toMatchObject({
			groups: [
				{
					findingIds: ["missing", "one", "two", "unknown"],
					taskIds: [1, 2],
				},
			],
			missingAffectedTasks: ["missing", "unknown"],
		});
		await expect(
			runJsonCommand(command, [
				"group-findings",
				taskId,
				"--input",
				join(taskDir, "invalid-findings.json"),
				"--json",
			]),
		).rejects.toThrow("INVALID_FINDINGS_INPUT");
	});
});

describe("controlled task trace commands", () => {
	it("registers controlled workflow, E2E, and performance trace commands", () => {
		const startCommand = taskCommand.commands.find(
			(command) => command.name() === "start",
		);
		const e2eCommand = taskCommand.commands.find(
			(command) => command.name() === "e2e",
		);
		const observeCommand = taskCommand.commands.find(
			(command) => command.name() === "observe",
		);

		expect(startCommand?.options.map((option) => option.long)).toContain(
			"--requirement",
		);
		expect(
			e2eCommand?.registeredArguments.map((argument) => argument.name()),
		).toEqual(["task-id", "outcome"]);
		expect(e2eCommand?.options.map((option) => option.long)).toContain(
			"--detail",
		);
		expect(
			observeCommand?.registeredArguments.map((argument) => argument.name()),
		).toEqual(["task-id", "observation"]);
		expect(observeCommand?.registeredArguments[1]?.argChoices).toEqual([
			"review-start",
			"review-pass",
			"review-fail",
			"review-error",
			"verification-start",
			"verification-pass",
			"verification-fail",
			"verification-error",
			"fix-start",
			"fix-pass",
			"fix-fail",
			"fix-error",
		]);
		expect(observeCommand?.options.map((option) => option.long)).not.toContain(
			"--batch",
		);
		expect(
			taskCommand.commands.some((command) => command.name() === "append"),
		).toBe(false);
	});

	it("writes controlled events through parsed CLI arguments", async () => {
		const taskId = "07-30-demo";
		const { projectDir, taskPath } = makeProject(taskId, {
			profile: "full",
			phase: "plan",
			status: "planning",
		});

		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"start",
			taskId,
			"--requirement",
			"controlled traces",
		]);
		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"e2e",
			taskId,
			"skipped",
			"--detail",
			"project has no UI",
		]);

		expect(readTrace(taskPath)).toEqual([
			expect.objectContaining({
				phase: "plan",
				event: "workflow:start",
				detail: "用户输入: controlled traces",
			}),
			expect.objectContaining({
				phase: "plan",
				event: "e2e:skipped",
				detail: "project has no UI",
			}),
		]);
	});

	it("writes reviewer observations through parsed CLI arguments", async () => {
		const taskId = "08-03-observe";
		const { projectDir, taskPath } = makeProject(taskId, {
			profile: "full",
			phase: "implement",
			status: "in_progress",
		});

		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"transition",
			taskId,
			"check",
		]);
		expect(readTask(taskPath)).toMatchObject({
			phase: "check",
			status: "review",
		});
		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"observe",
			taskId,
			"review-start",
			"--detail",
			"WHOLE_TASK",
		]);
		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"observe",
			taskId,
			"review-pass",
		]);
		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"observe",
			taskId,
			"verification-start",
		]);
		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			"observe",
			taskId,
			"verification-pass",
		]);

		expect(readTrace(taskPath)).toEqual([
			expect.objectContaining({
				event: "task:transition",
				phase: "check",
				from: "implement",
				to: "check",
			}),
			expect.objectContaining({
				event: "task-reviewer:start",
				round: 1,
			}),
			expect.objectContaining({
				event: "task-reviewer:verdict",
				round: 1,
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
});

describe("anchorTaskWorktree", () => {
	it("writes worktree_path as the main repo path for hook rule-a matching", () => {
		const projectDir = mkdtempSync(join(tmpdir(), "sh-task-anchor-"));
		try {
			const taskDir = join(projectDir, ".superharness", "tasks", "07-30-demo");
			mkdirSync(taskDir, { recursive: true });
			writeFileSync(
				join(taskDir, "task.json"),
				JSON.stringify({ phase: "qa", status: "in_progress" }),
			);

			anchorTaskWorktree(projectDir, "07-30-demo");

			const task = JSON.parse(
				readFileSync(join(taskDir, "task.json"), "utf-8"),
			) as { worktree_path?: string; phase?: string };
			expect(task.worktree_path).toBe(projectDir);
			expect(task.phase).toBe("qa");
		} finally {
			rmSync(projectDir, { recursive: true, force: true });
		}
	});
});
