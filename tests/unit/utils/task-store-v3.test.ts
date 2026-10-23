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
	materializeTask,
	readTaskRecord,
} from "../../../src/utils/task-store.js";

const tempDirs: string[] = [];

function makeProject(): string {
	const directory = mkdtempSync(join(tmpdir(), "sh-task-v3-"));
	tempDirs.push(directory);
	mkdirSync(join(directory, ".superharness"), { recursive: true });
	return directory;
}

afterEach(() => {
	for (const directory of tempDirs.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

describe("schema v3 task store", () => {
	it("materializes a schema v3 task without workflow state", () => {
		const projectDir = makeProject();

		const created = materializeTask({
			projectDir,
			taskId: "runtime-slim",
			title: "Runtime slim",
		});

		expect(created).toMatchObject({ created: true });
		const state = JSON.parse(readFileSync(created.taskPath, "utf-8")) as Record<
			string,
			unknown
		>;
		expect(state).toMatchObject({
			schema_version: 3,
			task_id: "runtime-slim",
			title: "Runtime slim",
			artifacts: { plan: null, reviews: [] },
			repositories: { primary: { path: ".", primary: true } },
		});
		expect(state).not.toHaveProperty("phase");
		expect(state).not.toHaveProperty("status");
		expect(state).not.toHaveProperty("profile");
		expect(state).not.toHaveProperty("completion");
		expect(readTaskRecord(projectDir, "runtime-slim").mode).toBe("task-backed");
	});

	it("reuses an existing schema v3 task", () => {
		const projectDir = makeProject();
		materializeTask({
			projectDir,
			taskId: "runtime-slim",
			title: "Runtime slim",
		});

		const reused = materializeTask({
			projectDir,
			taskId: "runtime-slim",
			title: "Ignored replacement",
		});

		expect(reused).toMatchObject({ created: false });
	});

	it("keeps legacy tasks read-only", () => {
		const projectDir = makeProject();
		const taskDir = join(projectDir, ".superharness", "tasks", "legacy");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			'{"title":"Legacy","phase":"implement","status":"in_progress"}\n',
		);

		expect(readTaskRecord(projectDir, "legacy").mode).toBe("legacy-readonly");
		expect(() =>
			materializeTask({
				projectDir,
				taskId: "legacy",
				title: "Replacement",
			}),
		).toThrow("LEGACY_TASK_READ_ONLY");
	});
});
