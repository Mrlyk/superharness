import type { TaskState } from "./task-store.js";

export type DagTaskStatus =
	| "pending"
	| "in_progress"
	| "completed"
	| "blocked"
	| "needs_context"
	| "needs_replan";

export interface PlannedTaskItem extends Record<string, unknown> {
	id: number;
	name: string;
	status: DagTaskStatus;
	depends_on: number[];
	focused_verification: string[];
	commit?: string;
	changed_paths?: string[];
}

export interface DagValidationError {
	code: string;
	taskId?: number;
	detail: string;
}

export interface DagValidationResult {
	valid: boolean;
	errors: DagValidationError[];
}

export type ParsedTaskPlan =
	| {
			mode: "dag";
			tasks: PlannedTaskItem[];
			validation: DagValidationResult;
	  }
	| { mode: "lite-serial"; tasks: Array<Record<string, unknown>> };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlannedTask(value: unknown): value is PlannedTaskItem {
	return (
		isRecord(value) &&
		typeof value.id === "number" &&
		typeof value.name === "string" &&
		[
			"pending",
			"in_progress",
			"completed",
			"blocked",
			"needs_context",
			"needs_replan",
		].includes(String(value.status)) &&
		Array.isArray(value.depends_on) &&
		value.depends_on.every((dependency) => typeof dependency === "number") &&
		Array.isArray(value.focused_verification) &&
		value.focused_verification.every((item) => typeof item === "string")
	);
}

export function parseTaskPlan(state: TaskState): ParsedTaskPlan {
	const rawTasks: unknown = state.tasks ?? [];
	if (state.profile === "lite") {
		return {
			mode: "lite-serial",
			tasks: Array.isArray(rawTasks) ? rawTasks.filter(isRecord) : [],
		};
	}
	if (!Array.isArray(rawTasks) || !rawTasks.every(isPlannedTask)) {
		throw new Error("FULL_DAG_METADATA_REQUIRED");
	}
	const validation = validateTaskDag(rawTasks);
	return {
		mode: "dag",
		tasks: rawTasks,
		validation,
	};
}

export function validateTaskDag(tasks: PlannedTaskItem[]): DagValidationResult {
	const errors: DagValidationError[] = [];
	const ids = new Set<number>();
	const byId = new Map<number, PlannedTaskItem>();

	for (const task of tasks) {
		if (!Number.isSafeInteger(task.id) || task.id < 1) {
			errors.push({
				code: "INVALID_TASK_ID",
				taskId: task.id,
				detail: "task id must be a positive safe integer",
			});
			continue;
		}
		if (ids.has(task.id)) {
			errors.push({
				code: "DUPLICATE_TASK_ID",
				taskId: task.id,
				detail: `task id ${task.id} is declared more than once`,
			});
			continue;
		}
		ids.add(task.id);
		byId.set(task.id, task);
	}

	for (const task of tasks) {
		for (const dependency of task.depends_on) {
			if (!byId.has(dependency)) {
				errors.push({
					code: "UNKNOWN_DEPENDENCY",
					taskId: task.id,
					detail: `task ${task.id} depends on unknown task ${dependency}`,
				});
			}
		}
		if (task.focused_verification.length === 0) {
			errors.push({
				code: "MISSING_VERIFICATION",
				taskId: task.id,
				detail: "focused_verification must be non-empty",
			});
		}
		errors.push(...sliceVerificationErrors(task));
	}

	const cycle = findCycle(byId);
	if (cycle.length > 0) {
		errors.push({
			code: "DEPENDENCY_CYCLE",
			taskId: cycle[0],
			detail: `dependency cycle: ${cycle.join(" -> ")}`,
		});
	}
	return { valid: errors.length === 0, errors };
}

function nonEmptyString(value: unknown): boolean {
	return typeof value === "string" && value.length > 0;
}

function sliceVerificationErrors(task: PlannedTaskItem): DagValidationError[] {
	const slices = task.behavior_slices;
	if (!Array.isArray(slices)) return [];
	const errors: DagValidationError[] = [];
	const invalid = (index: number, message: string): DagValidationError => ({
		code: "INVALID_SLICE_VERIFICATION",
		taskId: task.id,
		detail: `behavior_slices[${index}]: ${message}`,
	});
	slices.forEach((slice, index) => {
		if (!isRecord(slice) || !("verification" in slice)) return;
		const verification = slice.verification;
		if (!isRecord(verification)) {
			errors.push(invalid(index, "verification must be an object"));
			return;
		}
		if (verification.mode === "tested") {
			if (!nonEmptyString(verification.risk)) {
				errors.push(invalid(index, "tested slice requires a non-empty risk"));
			}
			return;
		}
		if (verification.mode === "verified") {
			if (!nonEmptyString(verification.gate)) {
				errors.push(invalid(index, "verified slice requires a non-empty gate"));
			}
			if (!nonEmptyString(verification.reason_no_test)) {
				errors.push(
					invalid(index, "verified slice requires a non-empty reason_no_test"),
				);
			}
			return;
		}
		errors.push(
			invalid(index, 'verification.mode must be "tested" or "verified"'),
		);
	});
	return errors;
}

function findCycle(tasks: Map<number, PlannedTaskItem>): number[] {
	const visiting = new Set<number>();
	const visited = new Set<number>();
	const path: number[] = [];
	const visit = (taskId: number): number[] => {
		if (visiting.has(taskId)) {
			const start = path.indexOf(taskId);
			return [...path.slice(start), taskId];
		}
		if (visited.has(taskId)) return [];
		visiting.add(taskId);
		path.push(taskId);
		for (const dependency of tasks.get(taskId)?.depends_on ?? []) {
			if (!tasks.has(dependency)) continue;
			const cycle = visit(dependency);
			if (cycle.length > 0) return cycle;
		}
		path.pop();
		visiting.delete(taskId);
		visited.add(taskId);
		return [];
	};
	for (const taskId of [...tasks.keys()].sort((left, right) => left - right)) {
		const cycle = visit(taskId);
		if (cycle.length > 0) return cycle;
	}
	return [];
}
