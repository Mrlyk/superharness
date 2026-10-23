import { execFileSync } from "node:child_process";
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
import { afterEach, describe, expect, it } from "vitest";
import { createTaskCommand } from "../../../src/commands/task.js";

const tempDirs: string[] = [];

function makeProject(): string {
	const directory = mkdtempSync(join(tmpdir(), "sh-task-command-v3-"));
	tempDirs.push(directory);
	return directory;
}

function git(projectDir: string, args: string[]): string {
	return execFileSync("git", args, {
		cwd: projectDir,
		encoding: "utf-8",
	}).trim();
}

function makeRepository(): string {
	const directory = makeProject();
	git(directory, ["init", "-q", "-b", "main"]);
	git(directory, ["config", "user.email", "test@example.com"]);
	git(directory, ["config", "user.name", "Test"]);
	writeFileSync(join(directory, "README.md"), "base\n");
	git(directory, ["add", "README.md"]);
	git(directory, ["commit", "-qm", "base"]);
	return directory;
}

afterEach(() => {
	process.exitCode = undefined;
	for (const directory of tempDirs.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

describe("schema v3 task command", () => {
	it("materializes a schema v3 task through the public create command", async () => {
		const projectDir = makeProject();
		const output: string[] = [];
		const command = createTaskCommand({
			cwd: () => projectDir,
			writeOutput: (value) => output.push(value),
		});

		expect(command.commands.map((entry) => entry.name())).toEqual(
			expect.arrayContaining(["create", "commit", "worktree", "repos"]),
		);
		await command.parseAsync([
			"node",
			"task",
			"create",
			"runtime",
			"--title",
			"Runtime task",
			"--json",
		]);

		const taskPath = join(
			projectDir,
			".superharness",
			"tasks",
			"runtime",
			"task.json",
		);
		expect(JSON.parse(output.join(""))).toEqual({
			taskPath,
			created: true,
		});
		expect(JSON.parse(readFileSync(taskPath, "utf-8"))).toMatchObject({
			schema_version: 3,
			task_id: "runtime",
			title: "Runtime task",
			artifacts: { plan: null, reviews: [] },
		});
	});

	it("commits Task-backed plan artifacts through the public command", async () => {
		const projectDir = makeRepository();
		await createTaskCommand({
			cwd: () => projectDir,
			writeOutput: () => {},
		}).parseAsync([
			"node",
			"task",
			"create",
			"runtime",
			"--title",
			"Runtime task",
			"--json",
		]);
		const taskDir = join(projectDir, ".superharness", "tasks", "runtime");
		const taskPath = join(taskDir, "task.json");
		const task = JSON.parse(readFileSync(taskPath, "utf-8"));
		task.artifacts.plan = "plan.md";
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(taskPath, `${JSON.stringify(task)}\n`);
		writeFileSync(join(taskDir, "plan.md"), "# Runtime plan\n");

		const output: string[] = [];
		const command = createTaskCommand({
			cwd: () => projectDir,
			writeOutput: (value) => output.push(value),
		});

		await command.parseAsync(["node", "task", "commit", "runtime", "--json"]);

		const result = JSON.parse(output.join("")) as {
			created: boolean;
			commit: string;
			files: string[];
		};
		expect(result).toMatchObject({
			created: true,
			files: [
				".superharness/tasks/runtime/plan.md",
				".superharness/tasks/runtime/task.json",
			],
		});
		expect(result.commit).toMatch(/^[a-f0-9]{40}$/);
		expect(
			git(projectDir, ["show", "--format=", "--name-only", "HEAD"])
				.split("\n")
				.filter(Boolean)
				.sort(),
		).toEqual(result.files);
		expect(git(projectDir, ["log", "-1", "--format=%s"])).toBe(
			"docs(task): record implementation plan",
		);
	});

	it("rejects a blank title without creating task state", async () => {
		const projectDir = makeProject();
		const previousExitCode = process.exitCode;
		process.exitCode = undefined;
		try {
			await createTaskCommand({
				cwd: () => projectDir,
			}).parseAsync([
				"node",
				"task",
				"create",
				"runtime",
				"--title",
				"   ",
				"--json",
			]);

			expect(process.exitCode).toBe(1);
			expect(
				existsSync(
					join(projectDir, ".superharness", "tasks", "runtime", "task.json"),
				),
			).toBe(false);
		} finally {
			process.exitCode = previousExitCode;
		}
	});

	it("does not expose legacy workflow operations", () => {
		const command = createTaskCommand();

		expect(command.commands.map((entry) => entry.name())).not.toEqual(
			expect.arrayContaining([
				"validate",
				"transition",
				"item",
				"start",
				"e2e",
				"observe",
				"record-heads",
				"evidence",
			]),
		);
	});
});
