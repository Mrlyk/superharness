import { lstatSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { commitPaths } from "./git-path-commit.js";
import { readTaskRecord } from "./task-store.js";

export interface CommitTaskPlanInput {
	projectDir: string;
	taskId: string;
}

export interface CommitTaskPlanResult {
	created: boolean;
	commit: string;
	files: string[];
}

const PLAN_ARTIFACT = "plan.md";
const COMMIT_MESSAGE = "docs(task): record implementation plan";

export function commitTaskPlan(
	input: CommitTaskPlanInput,
): CommitTaskPlanResult {
	const projectDir = resolve(input.projectDir);
	const record = readTaskRecord(projectDir, input.taskId);
	if (record.mode === "legacy-readonly") {
		throw new Error(`LEGACY_TASK_READ_ONLY: ${input.taskId}`);
	}
	const artifact = record.state.artifacts?.plan;
	if (artifact === null || artifact === undefined || artifact === "") {
		throw new Error(`MISSING_PLAN_ARTIFACT: ${input.taskId}`);
	}
	if (artifact !== PLAN_ARTIFACT) {
		throw new Error(
			`INVALID_PLAN_ARTIFACT: ${input.taskId}: ${String(artifact)}`,
		);
	}

	const taskDir = dirname(record.path);
	const planPath = resolve(taskDir, PLAN_ARTIFACT);
	let planIsFile = false;
	try {
		planIsFile = lstatSync(planPath).isFile();
	} catch {
		throw new Error(`MISSING_PLAN_ARTIFACT: ${input.taskId}: ${PLAN_ARTIFACT}`);
	}
	if (!planIsFile || !lstatSync(record.path).isFile()) {
		throw new Error(
			`INVALID_PLAN_ARTIFACT: ${input.taskId}: regular files required`,
		);
	}
	const files = [planPath, record.path]
		.map((path) => relative(projectDir, path).replaceAll("\\", "/"))
		.sort();
	return commitPaths({ projectDir, files, message: COMMIT_MESSAGE });
}
