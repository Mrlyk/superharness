import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	type TaskState,
	appendTaskTrace,
	readTaskState,
} from "./task-store.js";

type ControlledTaskTraceEvent =
	| "workflow:start"
	| "e2e:gate-passed"
	| "e2e:skipped"
	| "task-reviewer:start"
	| "task-reviewer:verdict"
	| "verification:start"
	| "verification:result"
	| "fix-group:start"
	| "fix-group:result";

export interface TaskTraceWriteResult {
	changed: boolean;
	event: ControlledTaskTraceEvent;
	detail: string;
}

export type E2eTraceOutcome = "passed" | "skipped";

export interface E2eTraceInput {
	outcome: E2eTraceOutcome;
	detail: string;
}

export const PERFORMANCE_OBSERVATIONS = [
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
] as const;

export type PerformanceObservation = (typeof PERFORMANCE_OBSERVATIONS)[number];

export interface PerformanceTraceInput {
	observation: PerformanceObservation;
	detail?: string;
	shardId?: string;
	fixGroup?: string;
	repository?: string;
}

interface TaskTraceContext {
	tracePath: string;
	task: TaskState;
}

function validateTaskId(taskId: string): void {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
}

function resolveTaskContext(
	projectDir: string,
	taskId: string,
): TaskTraceContext {
	validateTaskId(taskId);
	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	return {
		tracePath: join(taskDir, "trace.jsonl"),
		task: readTaskState(join(taskDir, "task.json")),
	};
}

export function readTraceEvents(
	tracePath: string,
): Array<Record<string, unknown>> {
	if (!existsSync(tracePath)) return [];
	const content = readFileSync(tracePath, "utf-8");
	const events: Array<Record<string, unknown>> = [];
	for (const line of content.split("\n")) {
		if (!line.trim()) continue;
		try {
			const event: unknown = JSON.parse(line);
			if (typeof event !== "object" || event === null || Array.isArray(event)) {
				throw new Error("invalid event");
			}
			events.push(event as Record<string, unknown>);
		} catch {
			throw new Error(`Invalid task trace: ${tracePath}`);
		}
	}
	return events;
}

function workflowProfile(task: TaskState): "lite" | undefined {
	if (task.profile === "lite") {
		if (task.phase !== "implement" || task.status !== "in_progress") {
			throw new Error("Lite workflow start requires implement/in_progress");
		}
		return "lite";
	}
	if (task.profile === undefined || task.profile === "full") {
		if (task.phase !== "plan" || task.status !== "planning") {
			throw new Error("Full workflow start requires plan/planning");
		}
		return undefined;
	}
	throw new Error(`Invalid task profile: ${String(task.profile)}`);
}

export function startTaskTrace(
	projectDir: string,
	taskId: string,
	requirement: string,
): TaskTraceWriteResult {
	const summary = requirement.trim();
	if (!summary) throw new Error("Workflow start requires --requirement");
	const context = resolveTaskContext(projectDir, taskId);
	const profile = workflowProfile(context.task);
	const phase = context.task.phase as string;
	const detail = `用户输入: ${summary}`;
	const starts = readTraceEvents(context.tracePath).filter(
		(event) => event.event === "workflow:start",
	);
	if (starts.length > 0) {
		const matches = starts.every(
			(event) =>
				event.phase === phase &&
				event.detail === detail &&
				event.profile === profile,
		);
		if (!matches) throw new Error("Conflicting workflow:start trace event");
		return { changed: false, event: "workflow:start", detail };
	}
	appendTaskTrace(context.tracePath, {
		ts: new Date().toISOString(),
		phase,
		event: "workflow:start",
		detail,
		profile,
	});
	return { changed: true, event: "workflow:start", detail };
}

function validateE2eTask(task: TaskState): void {
	if (task.profile !== undefined && task.profile !== "full") {
		throw new Error("E2E trace requires a Full task");
	}
	if (task.phase !== "plan" || task.status !== "planning") {
		throw new Error("E2E trace requires plan/planning");
	}
}

function readE2eState(
	events: Array<Record<string, unknown>>,
): E2eTraceInput | null {
	let state: E2eTraceInput | null = null;
	for (const event of events) {
		if (event.event !== "e2e:gate-passed" && event.event !== "e2e:skipped") {
			continue;
		}
		if (typeof event.detail !== "string") {
			throw new Error("Invalid E2E trace event detail");
		}
		const next: E2eTraceInput = {
			outcome: event.event === "e2e:gate-passed" ? "passed" : "skipped",
			detail: event.detail,
		};
		if (state === null) {
			state = next;
			continue;
		}
		if (state.outcome === "skipped") {
			if (next.outcome === "skipped" && next.detail === state.detail) continue;
			throw new Error("Conflicting E2E trace history after skipped outcome");
		}
		if (next.outcome === "passed") {
			if (next.detail === state.detail) continue;
			throw new Error("Conflicting e2e:gate-passed trace event");
		}
		state = next;
	}
	return state;
}

export function recordTaskE2eTrace(
	projectDir: string,
	taskId: string,
	input: E2eTraceInput,
): TaskTraceWriteResult {
	if (input.outcome !== "passed" && input.outcome !== "skipped") {
		throw new Error(`Invalid E2E outcome: ${String(input.outcome)}`);
	}
	const detail = input.detail.trim();
	if (!detail) throw new Error("E2E trace requires --detail");
	const context = resolveTaskContext(projectDir, taskId);
	validateE2eTask(context.task);
	const state = readE2eState(readTraceEvents(context.tracePath));
	if (state?.outcome === "skipped") {
		if (input.outcome === "skipped" && state.detail === detail) {
			return { changed: false, event: "e2e:skipped", detail };
		}
		throw new Error("Conflicting E2E trace event after skipped outcome");
	}
	if (state?.outcome === "passed" && input.outcome === "passed") {
		if (state.detail !== detail) {
			throw new Error("Conflicting e2e:gate-passed trace event");
		}
		return { changed: false, event: "e2e:gate-passed", detail };
	}
	const event = input.outcome === "passed" ? "e2e:gate-passed" : "e2e:skipped";
	appendTaskTrace(context.tracePath, {
		ts: new Date().toISOString(),
		phase: "plan",
		event,
		detail,
	});
	return { changed: true, event, detail };
}

interface PerformanceEventDefinition {
	stage: "review" | "verification" | "fix";
	event: ControlledTaskTraceEvent;
	status?: "PASS" | "FAIL" | "ERROR";
}

function performanceDefinition(
	observation: PerformanceObservation,
): PerformanceEventDefinition {
	if (!PERFORMANCE_OBSERVATIONS.includes(observation)) {
		throw new Error(`Invalid performance observation: ${String(observation)}`);
	}
	const status = observation.endsWith("-pass")
		? "PASS"
		: observation.endsWith("-fail")
			? "FAIL"
			: observation.endsWith("-error")
				? "ERROR"
				: undefined;
	if (observation.startsWith("review-")) {
		return {
			stage: "review",
			event: status ? "task-reviewer:verdict" : "task-reviewer:start",
			status,
		};
	}
	if (observation.startsWith("fix-")) {
		return {
			stage: "fix",
			event: status ? "fix-group:result" : "fix-group:start",
			status,
		};
	}
	return {
		stage: "verification",
		event: status ? "verification:result" : "verification:start",
		status,
	};
}

function performanceEvents(
	events: Array<Record<string, unknown>>,
	definition: PerformanceEventDefinition,
): Array<Record<string, unknown>> {
	const names =
		definition.stage === "review"
			? new Set(["task-reviewer:start", "task-reviewer:verdict"])
			: definition.stage === "fix"
				? new Set(["fix-group:start", "fix-group:result"])
				: new Set(["verification:start", "verification:result"]);
	return events.filter((event) => names.has(String(event.event)));
}

function observationFields(input: PerformanceTraceInput) {
	for (const value of [input.shardId, input.fixGroup, input.repository]) {
		if (value !== undefined && !value.trim())
			throw new Error("Invalid observation scope");
	}
	return {
		...(input.shardId === undefined ? {} : { shard_id: input.shardId }),
		...(input.fixGroup === undefined ? {} : { fix_group: input.fixGroup }),
		...(input.repository === undefined ? {} : { repository: input.repository }),
	};
}

function scopeKey(value: Record<string, unknown>): string {
	return ["shard_id", "fix_group", "repository"]
		.map((key) => `${key}=${String(value[key] ?? "")}`)
		.join("|");
}

/** 记录 reviewer 与最终验证的受控起止事件，供 trace 和效能快照计算实际耗时。 */
export function recordTaskPerformanceTrace(
	projectDir: string,
	taskId: string,
	input: PerformanceTraceInput,
): TaskTraceWriteResult {
	const definition = performanceDefinition(input.observation);
	const fields = observationFields(input);
	const context = resolveTaskContext(projectDir, taskId);
	const expectedPhase = definition.stage === "fix" ? "implement" : "check";
	const expectedStatus = definition.stage === "fix" ? "in_progress" : "review";
	if (
		context.task.phase !== expectedPhase ||
		context.task.status !== expectedStatus
	) {
		throw new Error(
			`Performance observation requires ${expectedPhase}/${expectedStatus}`,
		);
	}
	const events = performanceEvents(
		readTraceEvents(context.tracePath),
		definition,
	);
	const starts = events.filter((event) =>
		String(event.event).endsWith(":start"),
	);
	const results = events.filter(
		(event) => !String(event.event).endsWith(":start"),
	);
	const scopedStarts = starts.filter(
		(event) => scopeKey(event) === scopeKey(fields),
	);
	const scopedResults = results.filter(
		(event) => scopeKey(event) === scopeKey(fields),
	);
	const openStart = [...scopedStarts]
		.reverse()
		.find(
			(start) => !scopedResults.some((result) => result.round === start.round),
		);
	const detail =
		input.detail?.trim() ||
		definition.status ||
		(definition.stage === "review"
			? "WHOLE_TASK"
			: definition.stage === "fix"
				? "fix group"
				: "full");
	if (!definition.status) {
		const ts = new Date().toISOString();
		if (openStart) {
			const interruptedRound =
				typeof openStart.round === "number"
					? openStart.round
					: scopedStarts.indexOf(openStart) + 1;
			appendTaskTrace(context.tracePath, {
				ts,
				phase: expectedPhase,
				event:
					definition.stage === "review"
						? "task-reviewer:verdict"
						: definition.stage === "fix"
							? "fix-group:result"
							: "verification:result",
				detail: "interrupted before explicit retry",
				round: interruptedRound,
				status: "ERROR",
				reason: "interrupted",
				durationMs: 0,
				...fields,
			});
		}
		const round =
			Math.max(
				scopedStarts.length,
				...scopedStarts.map((event) =>
					typeof event.round === "number" ? event.round : 0,
				),
			) + 1;
		appendTaskTrace(context.tracePath, {
			ts,
			phase: expectedPhase,
			event: definition.event,
			detail,
			round,
			...fields,
		});
		return { changed: true, event: definition.event, detail };
	}
	if (!openStart) {
		const latest = scopedResults.at(-1);
		if (latest?.status === definition.status) {
			return { changed: false, event: definition.event, detail };
		}
		throw new Error(`No open ${definition.stage} observation`);
	}
	appendTaskTrace(context.tracePath, {
		ts: new Date().toISOString(),
		phase: expectedPhase,
		event: definition.event,
		detail,
		round: Number(openStart.round),
		status: definition.status,
		...fields,
	});
	return { changed: true, event: definition.event, detail };
}
