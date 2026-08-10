import { expect, it } from "vitest";
import { parseTaskPlan, validateTaskDag } from "../../../src/utils/task-dag.js";
import type { PlannedTaskItem } from "../../../src/utils/task-dag.js";

const independentTasks: PlannedTaskItem[] = [
	{
		id: 1,
		name: "plan facts",
		status: "pending",
		depends_on: [],
		focused_verification: ["npx vitest run tests/unit/utils/task-dag.test.ts"],
	},
	{
		id: 2,
		name: "item state",
		status: "pending",
		depends_on: [],
		focused_verification: [
			"npx vitest run tests/unit/utils/task-item-repo.test.ts",
		],
	},
];

it("accepts an independent full DAG, rejects incomplete Full metadata, and keeps Lite serial", () => {
	expect(validateTaskDag(independentTasks)).toEqual({
		valid: true,
		errors: [],
	});
	expect(parseTaskPlan({ tasks: independentTasks })).toMatchObject({
		mode: "dag",
		tasks: independentTasks,
		validation: { valid: true, errors: [] },
	});

	const serialTasks = [{ id: 1, name: "lite task", status: "pending" }];
	expect(() => parseTaskPlan({ tasks: serialTasks })).toThrow(
		"FULL_DAG_METADATA_REQUIRED",
	);
	expect(parseTaskPlan({ profile: "lite", tasks: serialTasks })).toEqual({
		mode: "lite-serial",
		tasks: serialTasks,
	});
});

it("reports stable validation errors for ids, dependencies, cycles, and verification", () => {
	const invalidTasks = [
		{ ...independentTasks[0], depends_on: [99] },
		{ ...independentTasks[1], id: 1, depends_on: [] },
		{ ...independentTasks[1], id: 3, focused_verification: [] },
	];

	expect(validateTaskDag(invalidTasks).errors).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ code: "DUPLICATE_TASK_ID", taskId: 1 }),
			expect.objectContaining({ code: "UNKNOWN_DEPENDENCY", taskId: 1 }),
			expect.objectContaining({ code: "MISSING_VERIFICATION", taskId: 3 }),
		]),
	);

	expect(
		validateTaskDag([
			{ ...independentTasks[0], depends_on: [2] },
			{ ...independentTasks[1], depends_on: [1] },
		]),
	).toMatchObject({
		valid: false,
		errors: [
			expect.objectContaining({
				code: "DEPENDENCY_CYCLE",
				detail: "dependency cycle: 1 -> 2 -> 1",
			}),
		],
	});

	expect(validateTaskDag([{ ...independentTasks[0], id: 0 }]).errors).toEqual([
		expect.objectContaining({ code: "INVALID_TASK_ID" }),
	]);
});

it("rejects malformed Full task containers and incomplete items", () => {
	expect(() =>
		parseTaskPlan({ tasks: "invalid" } as unknown as Parameters<
			typeof parseTaskPlan
		>[0]),
	).toThrow("FULL_DAG_METADATA_REQUIRED");

	expect(() =>
		parseTaskPlan({
			tasks: [
				independentTasks[0],
				"invalid",
				{ ...independentTasks[1], depends_on: ["task-1"] },
			],
		} as unknown as Parameters<typeof parseTaskPlan>[0]),
	).toThrow("FULL_DAG_METADATA_REQUIRED");
});

it("accepts recorded completion facts on planned tasks", () => {
	const completed: PlannedTaskItem = {
		...independentTasks[0],
		status: "completed",
		commit: "a".repeat(40),
		changed_paths: ["src/utils/task-dag.ts"],
	};
	expect(validateTaskDag([completed]).valid).toBe(true);
	expect(parseTaskPlan({ tasks: [completed] }).mode).toBe("dag");
});

it("validates behavior slice verification declarations and keeps legacy slices valid", () => {
	const withSlices = (slices: unknown): PlannedTaskItem => ({
		...independentTasks[0],
		behavior_slices: slices,
	});

	expect(
		validateTaskDag([
			withSlices([{ scenario: "legacy", expectation_source: "AC-1" }]),
		]).valid,
	).toBe(true);

	expect(
		validateTaskDag([
			withSlices([{ verification: { mode: "tested", risk: "boundary" } }]),
		]).valid,
	).toBe(true);
	expect(
		validateTaskDag([withSlices([{ verification: { mode: "tested" } }])])
			.errors,
	).toEqual([
		expect.objectContaining({
			code: "INVALID_SLICE_VERIFICATION",
			taskId: 1,
			detail: expect.stringContaining("behavior_slices[0]"),
		}),
	]);

	expect(
		validateTaskDag([
			withSlices([
				{
					verification: {
						mode: "verified",
						gate: "e2e case save-flow",
						reason_no_test: "static copy, no branching or state",
					},
				},
			]),
		]).valid,
	).toBe(true);
	expect(
		validateTaskDag([
			withSlices([{ verification: { mode: "verified", gate: "e2e" } }]),
		]).errors,
	).toEqual([
		expect.objectContaining({ code: "INVALID_SLICE_VERIFICATION", taskId: 1 }),
	]);

	expect(
		validateTaskDag([withSlices([{ verification: { mode: "manual" } }])])
			.errors,
	).toEqual([
		expect.objectContaining({ code: "INVALID_SLICE_VERIFICATION", taskId: 1 }),
	]);
	expect(
		validateTaskDag([withSlices([{ verification: "tested" }])]).errors,
	).toEqual([
		expect.objectContaining({ code: "INVALID_SLICE_VERIFICATION", taskId: 1 }),
	]);
});
