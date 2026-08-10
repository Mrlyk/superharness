import { execFileSync } from "node:child_process";
import {
	existsSync,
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
import { createTaskCommand } from "../../../src/commands/task.js";

const tempDirs: string[] = [];

function runGit(repoDir: string, args: string[]): void {
	execFileSync("git", args, { cwd: repoDir, stdio: "ignore" });
}

function makeProject(): { projectDir: string; taskId: string } {
	const projectDir = mkdtempSync(join(tmpdir(), "sh-task-worktree-"));
	tempDirs.push(projectDir);
	runGit(projectDir, ["init"]);
	runGit(projectDir, ["config", "user.email", "test@example.com"]);
	runGit(projectDir, ["config", "user.name", "Test User"]);
	writeFileSync(join(projectDir, "README.md"), "fixture\n");
	mkdirSync(join(projectDir, ".superharness", "tasks", "demo"), {
		recursive: true,
	});
	writeFileSync(
		join(projectDir, ".superharness", "worktree.yaml"),
		"worktree_dir: .worktrees\npost_create:\n  - npm install\nverify:\n  - npm test\n",
	);
	writeFileSync(
		join(projectDir, ".superharness", "tasks", "demo", "task.json"),
		JSON.stringify({ phase: "implement", status: "in_progress", tasks: [] }),
	);
	runGit(projectDir, ["add", "."]);
	runGit(projectDir, ["commit", "-m", "fixture"]);
	return { projectDir, taskId: "demo" };
}

async function runJson(projectDir: string, args: string[]): Promise<unknown> {
	const output: string[] = [];
	const write = vi
		.spyOn(process.stdout, "write")
		.mockImplementation((value) => {
			output.push(String(value));
			return true;
		});
	try {
		await createTaskCommand({ cwd: () => projectDir }).parseAsync([
			"node",
			"task",
			...args,
		]);
		return JSON.parse(output.join(""));
	} finally {
		write.mockRestore();
	}
}

afterEach(() => {
	for (const directory of tempDirs.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

describe("task worktree path", () => {
	it("returns the flat task target from the primary config", async () => {
		const { projectDir, taskId } = makeProject();

		expect(
			await runJson(projectDir, ["worktree", "path", taskId, "--json"]),
		).toEqual({
			path: join(realpathSync(projectDir), ".worktrees", "demo"),
			layout: "flat-v1",
			persisted: false,
		});
	});

	it("returns a persisted path as authoritative and labels a legacy layout", async () => {
		const { projectDir, taskId } = makeProject();
		const taskPath = join(
			projectDir,
			".superharness",
			"tasks",
			taskId,
			"task.json",
		);
		const flatPath = join(realpathSync(projectDir), ".worktrees", taskId);
		writeFileSync(taskPath, JSON.stringify({ worktree_path: flatPath }));
		expect(
			await runJson(projectDir, ["worktree", "path", taskId, "--json"]),
		).toEqual({
			path: flatPath,
			layout: "flat-v1",
			persisted: true,
		});

		const legacyPath = join(
			realpathSync(projectDir),
			".worktrees",
			taskId,
			"integration",
		);
		writeFileSync(taskPath, JSON.stringify({ worktree_path: legacyPath }));
		expect(
			await runJson(projectDir, ["worktree", "path", taskId, "--json"]),
		).toEqual({
			path: legacyPath,
			layout: "legacy",
			persisted: true,
		});
	});
});

describe("task worktree create", () => {
	it("creates the single task worktree with state copy and two-way writeback", async () => {
		const { projectDir, taskId } = makeProject();

		const result = (await runJson(projectDir, [
			"worktree",
			"create",
			taskId,
			"--json",
		])) as Record<string, unknown>;

		const expectedPath = join(realpathSync(projectDir), ".worktrees", taskId);
		expect(result).toMatchObject({
			mode: "task",
			path: expectedPath,
			branch: `superharness/${taskId}`,
			reused: false,
			post_create: ["npm install"],
			verify: ["npm test"],
		});
		expect((result.copied as string[]).at(-1)).toBe(
			join(".superharness", "tasks", taskId),
		);
		expect(
			existsSync(join(expectedPath, ".superharness", "worktree.yaml")),
		).toBe(true);
		const primaryTask = JSON.parse(
			readFileSync(
				join(projectDir, ".superharness", "tasks", taskId, "task.json"),
				"utf-8",
			),
		) as { worktree_path?: string };
		const copiedTask = JSON.parse(
			readFileSync(
				join(expectedPath, ".superharness", "tasks", taskId, "task.json"),
				"utf-8",
			),
		) as { worktree_path?: string };
		expect(primaryTask.worktree_path).toBe(expectedPath);
		expect(copiedTask.worktree_path).toBe(expectedPath);
	});

	it("reuses an existing worktree without re-copying state", async () => {
		const { projectDir, taskId } = makeProject();
		await runJson(projectDir, ["worktree", "create", taskId, "--json"]);
		const expectedPath = join(realpathSync(projectDir), ".worktrees", taskId);
		const markerPath = join(
			expectedPath,
			".superharness",
			"tasks",
			taskId,
			"task.json",
		);
		writeFileSync(markerPath, JSON.stringify({ marker: true }));

		const reused = (await runJson(projectDir, [
			"worktree",
			"create",
			taskId,
			"--json",
		])) as Record<string, unknown>;

		expect(reused).toMatchObject({
			mode: "task",
			path: expectedPath,
			branch: `superharness/${taskId}`,
			reused: true,
		});
		expect(JSON.parse(readFileSync(markerPath, "utf-8"))).toEqual({
			marker: true,
		});
	});

	it("refuses to reuse a registered worktree that sits on the wrong branch", async () => {
		const { projectDir, taskId } = makeProject();
		await runJson(projectDir, ["worktree", "create", taskId, "--json"]);
		const worktreePath = join(realpathSync(projectDir), ".worktrees", taskId);
		runGit(worktreePath, ["checkout", "-q", "-b", "unrelated-branch"]);

		await expect(
			runJson(projectDir, ["worktree", "create", taskId, "--json"]),
		).rejects.toThrow(/WORKTREE_BRANCH_MISMATCH.*unrelated-branch/);
	});

	it("does not register an --item source worktree option anymore", async () => {
		const { projectDir } = makeProject();
		const command = createTaskCommand({ cwd: () => projectDir });
		const worktree = command.commands.find(
			(candidate) => candidate.name() === "worktree",
		);
		const create = worktree?.commands.find(
			(candidate) => candidate.name() === "create",
		);
		const prune = worktree?.commands.find(
			(candidate) => candidate.name() === "prune",
		);

		expect(create?.options.map((option) => option.long)).not.toContain(
			"--item",
		);
		expect(prune?.options.map((option) => option.long)).not.toContain(
			"--batch",
		);
	});
});

describe("task worktree prune", () => {
	it("preserves the worktree of a task that is not completed", async () => {
		const { projectDir, taskId } = makeProject();
		await runJson(projectDir, ["worktree", "create", taskId, "--json"]);

		expect(
			await runJson(projectDir, ["worktree", "prune", taskId, "--json"]),
		).toMatchObject({
			taskId,
			status: "preserved",
			reason: "TASK_NOT_COMPLETED",
		});
	});

	it("removes the clean worktree of a completed task", async () => {
		const { projectDir, taskId } = makeProject();
		await runJson(projectDir, ["worktree", "create", taskId, "--json"]);
		const worktreePath = join(realpathSync(projectDir), ".worktrees", taskId);
		writeFileSync(
			join(projectDir, ".superharness", "tasks", taskId, "task.json"),
			JSON.stringify({
				phase: "complete",
				status: "completed",
				worktree_path: worktreePath,
			}),
		);
		runGit(worktreePath, ["add", "-A"]);
		runGit(worktreePath, ["commit", "-m", "task state"]);

		expect(
			await runJson(projectDir, ["worktree", "prune", taskId, "--json"]),
		).toMatchObject({ taskId, status: "removed" });
		expect(existsSync(worktreePath)).toBe(false);
	});
});
