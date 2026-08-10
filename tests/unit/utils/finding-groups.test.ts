import { expect, it } from "vitest";
import {
	groupFindings,
	parseFindingInputs,
} from "../../../src/utils/finding-groups.js";
import type { PlannedTaskItem } from "../../../src/utils/task-dag.js";

function task(
	id: number,
	overrides: Partial<PlannedTaskItem> = {},
): PlannedTaskItem {
	return {
		id,
		name: `task ${id}`,
		status: "completed",
		depends_on: [],
		focused_verification: ["npm test"],
		changed_paths: [`src/task-${id}.ts`],
		...overrides,
	};
}

it("rejects duplicate finding IDs before grouping", () => {
	expect(() =>
		parseFindingInputs({
			findings: [
				{ id: "task-1/F1", affectedTaskIds: [1] },
				{ id: "task-1/F1", affectedTaskIds: [2] },
			],
		}),
	).toThrow("INVALID_FINDINGS_INPUT");
});

it("falls back to one conservative group when findings lack task attribution", () => {
	expect(
		groupFindings({
			tasks: [task(1), task(2), task(3)],
			findings: [
				{ id: "f3", affectedTaskIds: [3] },
				{ id: "f1", affectedTaskIds: [1] },
				{ id: "f4" },
				{ id: "f5", affectedTaskIds: [99] },
			],
		}),
	).toEqual({
		groups: [
			{
				findingIds: ["f1", "f3", "f4", "f5"],
				taskIds: [1, 2, 3],
			},
		],
		missingAffectedTasks: ["f4", "f5"],
	});
});

it("groups findings by dependency and changed-path overlap", () => {
	expect(
		groupFindings({
			tasks: [task(1), task(2, { depends_on: [1] })],
			findings: [
				{ id: "later", affectedTaskIds: [2] },
				{ id: "first", affectedTaskIds: [1] },
			],
		}),
	).toEqual({
		groups: [{ findingIds: ["first", "later"], taskIds: [1, 2] }],
		missingAffectedTasks: [],
	});

	expect(
		groupFindings({
			tasks: [
				task(1, { changed_paths: ["src/shared.ts"] }),
				task(2, { changed_paths: ["src/shared.ts"] }),
				task(3, { changed_paths: ["src/other.ts"] }),
			],
			findings: [
				{ id: "a", affectedTaskIds: [1] },
				{ id: "b", affectedTaskIds: [2] },
				{ id: "c", affectedTaskIds: [3] },
			],
		}),
	).toEqual({
		groups: [
			{ findingIds: ["a", "b"], taskIds: [1, 2] },
			{ findingIds: ["c"], taskIds: [3] },
		],
		missingAffectedTasks: [],
	});
});
