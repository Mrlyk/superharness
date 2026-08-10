import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { pruneTaskWorktree } from "../../../src/utils/task-worktree-cleanup.js";

const roots: string[] = [];

function git(directory: string, args: string[]): string {
	return execFileSync("git", ["-C", directory, ...args], {
		encoding: "utf8",
	}).trim();
}

function makeRepo(prefix: string): string {
	const root = mkdtempSync(join(tmpdir(), prefix));
	roots.push(root);
	const repo = join(root, "repo");
	mkdirSync(repo);
	git(repo, ["init", "-q", "-b", "main"]);
	git(repo, ["config", "user.email", "test@example.com"]);
	git(repo, ["config", "user.name", "Test"]);
	writeFileSync(join(repo, "README.md"), "base\n");
	git(repo, ["add", "."]);
	git(repo, ["commit", "-qm", "base"]);
	return repo;
}

function writeTaskState(
	repo: string,
	taskId: string,
	state: Record<string, unknown>,
): void {
	const taskDir = join(repo, ".superharness", "tasks", taskId);
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(join(taskDir, "task.json"), JSON.stringify(state));
}

afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

it("removes the clean completed task worktree and retains its branch", () => {
	const repo = makeRepo("sh-prune-");
	const worktreePath = join(repo, "..", "worktrees", "demo");
	git(repo, ["worktree", "add", "-q", "-b", "superharness/demo", worktreePath]);
	writeFileSync(join(worktreePath, "change.txt"), "done\n");
	git(worktreePath, ["add", "."]);
	git(worktreePath, ["commit", "-qm", "done"]);
	const head = git(worktreePath, ["rev-parse", "HEAD"]);
	writeTaskState(repo, "demo", {
		phase: "complete",
		status: "completed",
		worktree_path: worktreePath,
	});

	expect(pruneTaskWorktree(repo, { taskId: "demo" })).toMatchObject({
		taskId: "demo",
		status: "removed",
	});
	expect(existsSync(worktreePath)).toBe(false);
	expect(git(repo, ["rev-parse", "superharness/demo"])).toBe(head);
	expect(pruneTaskWorktree(repo, { taskId: "demo" })).toMatchObject({
		status: "already_absent",
	});
});

it("preserves dirty, non-completed, branch-mismatched, and missing-path worktrees", () => {
	const repo = makeRepo("sh-prune-unsafe-");
	const dirtyPath = join(repo, "..", "worktrees", "dirty");
	git(repo, ["worktree", "add", "-q", "-b", "superharness/dirty", dirtyPath]);
	writeFileSync(join(dirtyPath, "dirty.txt"), "dirty\n");
	writeTaskState(repo, "dirty", {
		phase: "complete",
		status: "completed",
		worktree_path: dirtyPath,
	});
	expect(pruneTaskWorktree(repo, { taskId: "dirty" })).toMatchObject({
		status: "preserved",
		reason: "DIRTY_WORKTREE",
	});
	expect(existsSync(dirtyPath)).toBe(true);

	const activePath = join(repo, "..", "worktrees", "active");
	git(repo, ["worktree", "add", "-q", "-b", "superharness/active", activePath]);
	writeTaskState(repo, "active", {
		phase: "implement",
		status: "in_progress",
		worktree_path: activePath,
	});
	expect(pruneTaskWorktree(repo, { taskId: "active" })).toMatchObject({
		status: "preserved",
		reason: "TASK_NOT_COMPLETED",
	});

	const wrongPath = join(repo, "..", "worktrees", "wrong");
	git(repo, ["worktree", "add", "-q", "-b", "other-branch", wrongPath]);
	writeTaskState(repo, "wrong", {
		phase: "complete",
		status: "completed",
		worktree_path: wrongPath,
	});
	expect(pruneTaskWorktree(repo, { taskId: "wrong" })).toMatchObject({
		status: "preserved",
		reason: "BRANCH_MISMATCH",
	});

	writeTaskState(repo, "missing", {
		phase: "complete",
		status: "completed",
	});
	expect(pruneTaskWorktree(repo, { taskId: "missing" })).toMatchObject({
		status: "preserved",
		reason: "MISSING_WORKTREE_PATH",
	});

	writeTaskState(repo, "primary", {
		phase: "complete",
		status: "completed",
		worktree_path: repo,
	});
	expect(pruneTaskWorktree(repo, { taskId: "primary" })).toMatchObject({
		status: "preserved",
		reason: "PRIMARY_WORKTREE",
	});
});
