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
			repositories: [
				{
					id: "primary",
					path: expectedPath,
					branch: `superharness/${taskId}`,
					reused: false,
				},
			],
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

	it("refuses to reuse a registered worktree that sits on the wrong branch", async () => {
		const { projectDir, taskId } = makeProject();
		await runJson(projectDir, ["worktree", "create", taskId, "--json"]);
		const worktreePath = join(realpathSync(projectDir), ".worktrees", taskId);
		runGit(worktreePath, ["checkout", "-q", "-b", "unrelated-branch"]);

		await expect(
			runJson(projectDir, ["worktree", "create", taskId, "--json"]),
		).rejects.toThrow(/WORKTREE_BRANCH_MISMATCH.*unrelated-branch/);
	});
});
