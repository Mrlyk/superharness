import { execFileSync } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { commitTaskPlan } from "../../../src/utils/task-artifact-commit.js";

const roots: string[] = [];

function git(repo: string, args: string[]): string {
	return execFileSync("git", ["-C", repo, ...args], {
		encoding: "utf-8",
	}).trim();
}

function makeRepo(): string {
	const repo = mkdtempSync(join(tmpdir(), "sh-task-commit-"));
	roots.push(repo);
	git(repo, ["init", "-q", "-b", "main"]);
	git(repo, ["config", "user.email", "test@example.com"]);
	git(repo, ["config", "user.name", "Test"]);
	writeFileSync(join(repo, "README.md"), "base\n");
	git(repo, ["add", "README.md"]);
	git(repo, ["commit", "-qm", "base"]);
	return repo;
}

function writeTask(repo: string, plan: unknown = "plan.md"): void {
	const taskDir = join(repo, ".superharness", "tasks", "demo");
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(taskDir, "task.json"),
		`${JSON.stringify({
			schema_version: 3,
			task_id: "demo",
			artifacts: { plan, reviews: [] },
		})}\n`,
	);
	writeFileSync(join(taskDir, "plan.md"), "# Plan\n");
}

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
});

describe("commitTaskPlan", () => {
	it("commits only plan artifacts and preserves unrelated index state", () => {
		const repo = makeRepo();
		writeTask(repo);
		writeFileSync(join(repo, "staged.txt"), "keep staged\n");
		writeFileSync(join(repo, "untracked.txt"), "keep untracked\n");
		git(repo, ["add", "staged.txt"]);

		const result = commitTaskPlan({ projectDir: repo, taskId: "demo" });

		expect(result.created).toBe(true);
		expect(result.commit).toMatch(/^[a-f0-9]{40}$/);
		expect(result.files).toEqual([
			".superharness/tasks/demo/plan.md",
			".superharness/tasks/demo/task.json",
		]);
		expect(
			git(repo, ["show", "--format=", "--name-only", "HEAD"])
				.split("\n")
				.filter(Boolean)
				.sort(),
		).toEqual(result.files);
		expect(git(repo, ["diff", "--cached", "--name-only"])).toBe("staged.txt");
		expect(git(repo, ["status", "--short", "untracked.txt"])).toBe(
			"?? untracked.txt",
		);
		expect(git(repo, ["log", "-1", "--format=%s"])).toBe(
			"docs(task): record implementation plan",
		);

		const head = git(repo, ["rev-parse", "HEAD"]);
		expect(commitTaskPlan({ projectDir: repo, taskId: "demo" })).toEqual({
			created: false,
			commit: head,
			files: result.files,
		});
		expect(git(repo, ["rev-parse", "HEAD"])).toBe(head);
	});

	it("rejects missing and non-canonical plan artifacts", () => {
		const missing = makeRepo();
		writeTask(missing, null);
		expect(() =>
			commitTaskPlan({ projectDir: missing, taskId: "demo" }),
		).toThrow("MISSING_PLAN_ARTIFACT");

		const escaped = makeRepo();
		writeTask(escaped, "../outside.md");
		expect(() =>
			commitTaskPlan({ projectDir: escaped, taskId: "demo" }),
		).toThrow("INVALID_PLAN_ARTIFACT");

		const directory = makeRepo();
		writeTask(directory);
		const planPath = join(
			directory,
			".superharness",
			"tasks",
			"demo",
			"plan.md",
		);
		rmSync(planPath);
		mkdirSync(planPath);
		writeFileSync(join(planPath, "nested.md"), "# Nested\n");
		expect(() =>
			commitTaskPlan({ projectDir: directory, taskId: "demo" }),
		).toThrow("INVALID_PLAN_ARTIFACT");
	});

	it("restores the original index when commit fails", () => {
		const repo = makeRepo();
		writeTask(repo);
		git(repo, ["add", ".superharness/tasks/demo"]);
		git(repo, ["commit", "-qm", "task baseline"]);
		const planPath = join(repo, ".superharness", "tasks", "demo", "plan.md");
		writeFileSync(planPath, "# Staged plan\n");
		git(repo, ["add", ".superharness/tasks/demo/plan.md"]);
		writeFileSync(planPath, "# Working plan\n");
		writeFileSync(join(repo, "unrelated.txt"), "staged separately\n");
		git(repo, ["add", "unrelated.txt"]);
		const hook = join(repo, ".git", "hooks", "pre-commit");
		writeFileSync(hook, "#!/bin/sh\nexit 1\n");
		chmodSync(hook, 0o755);
		const head = git(repo, ["rev-parse", "HEAD"]);

		expect(() =>
			commitTaskPlan({ projectDir: repo, taskId: "demo" }),
		).toThrow();

		expect(git(repo, ["rev-parse", "HEAD"])).toBe(head);
		expect(git(repo, ["show", ":.superharness/tasks/demo/plan.md"])).toBe(
			"# Staged plan",
		);
		expect(readFileSync(planPath, "utf-8")).toBe("# Working plan\n");
		expect(git(repo, ["diff", "--cached", "--name-only"]).split("\n")).toEqual([
			".superharness/tasks/demo/plan.md",
			"unrelated.txt",
		]);
	});

	it("rejects legacy task state", () => {
		const repo = makeRepo();
		writeTask(repo);
		const taskPath = join(repo, ".superharness", "tasks", "demo", "task.json");
		const task = JSON.parse(readFileSync(taskPath, "utf-8"));
		task.schema_version = undefined;
		writeFileSync(taskPath, `${JSON.stringify(task)}\n`);

		expect(() => commitTaskPlan({ projectDir: repo, taskId: "demo" })).toThrow(
			"LEGACY_TASK_READ_ONLY",
		);
	});
});
