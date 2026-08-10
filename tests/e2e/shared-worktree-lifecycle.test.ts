import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createTaskCommand } from "../../src/commands/task.js";

const roots: string[] = [];

function git(directory: string, args: string[]): string {
	return execFileSync("git", ["-C", directory, ...args], {
		encoding: "utf8",
	}).trim();
}

function commitFile(directory: string, path: string, content: string): string {
	mkdirSync(join(directory, path, ".."), { recursive: true });
	writeFileSync(join(directory, path), content);
	git(directory, ["add", "--", path]);
	git(directory, ["commit", "-q", "--only", "-m", path, "--", path]);
	return git(directory, ["rev-parse", "HEAD"]);
}

async function runJson(
	projectDir: string,
	args: string[],
): Promise<Record<string, unknown>> {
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
		return JSON.parse(output.join("")) as Record<string, unknown>;
	} finally {
		write.mockRestore();
	}
}

async function run(projectDir: string, args: string[]): Promise<void> {
	await createTaskCommand({ cwd: () => projectDir }).parseAsync([
		"node",
		"task",
		...args,
	]);
}

function writeFindings(
	projectDir: string,
	taskId: string,
	findings: Array<{ id: string; affectedTaskIds?: number[] }>,
): string {
	const path = join(
		projectDir,
		".superharness",
		"tasks",
		taskId,
		"fix-findings.json",
	);
	writeFileSync(path, JSON.stringify({ findings }));
	return path;
}

afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

it("runs the shared-worktree Full lifecycle from dispatch facts to the review gate", async () => {
	const root = mkdtempSync(join(tmpdir(), "sh-shared-worktree-"));
	roots.push(root);
	const projectDir = join(root, "repo");
	mkdirSync(projectDir);
	git(projectDir, ["init", "-q", "-b", "main"]);
	git(projectDir, ["config", "user.email", "test@example.com"]);
	git(projectDir, ["config", "user.name", "Test"]);
	writeFileSync(join(projectDir, "README.md"), "base\n");
	const taskId = "08-07-shared";
	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(projectDir, ".superharness", "worktree.yaml"),
		"worktree_dir: ../worktrees\n",
	);
	git(projectDir, ["add", "."]);
	git(projectDir, ["commit", "-qm", "base"]);
	const baseSha = git(projectDir, ["rev-parse", "HEAD"]);
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify({
			profile: "full",
			phase: "implement",
			status: "in_progress",
			implementation: { base_sha: baseSha },
			tasks: [
				{
					id: 1,
					name: "first",
					status: "pending",
					depends_on: [],
					focused_verification: ["true"],
				},
				{
					id: 2,
					name: "second",
					status: "pending",
					depends_on: [1],
					focused_verification: ["true"],
				},
				{
					id: 3,
					name: "independent",
					status: "pending",
					depends_on: [],
					focused_verification: ["true"],
				},
			],
		}),
	);
	git(projectDir, ["add", "."]);
	git(projectDir, ["commit", "-qm", "task state"]);

	expect(
		await runJson(projectDir, ["validate", taskId, "--json"]),
	).toMatchObject({ valid: true, mode: "dag" });

	const created = await runJson(projectDir, [
		"worktree",
		"create",
		taskId,
		"--json",
	]);
	const worktree = created.path as string;
	expect(created).toMatchObject({
		mode: "task",
		branch: `superharness/${taskId}`,
		reused: false,
	});

	// 第一波：task 1 与 task 3 无依赖，同波并行 start；重试与完成顺序交错。
	await run(worktree, ["item", taskId, "1", "start"]);
	await run(worktree, ["item", taskId, "3", "start"]);
	await run(worktree, ["item", taskId, "1", "start"]);
	const firstCommit = commitFile(worktree, "src/first.ts", "first\n");
	await run(worktree, [
		"item",
		taskId,
		"1",
		"complete",
		"--commit",
		firstCommit,
	]);
	await run(worktree, [
		"item",
		taskId,
		"1",
		"complete",
		"--commit",
		firstCommit,
	]);

	await expect(run(worktree, ["transition", taskId, "check"])).resolves.toBe(
		undefined,
	);
	const afterEarlyCheck = JSON.parse(
		readFileSync(
			join(worktree, ".superharness", "tasks", taskId, "task.json"),
			"utf-8",
		),
	) as { phase: string };
	expect(afterEarlyCheck.phase).toBe("implement");

	const thirdCommit = commitFile(worktree, "src/third.ts", "third\n");
	await run(worktree, [
		"item",
		taskId,
		"3",
		"complete",
		"--commit",
		thirdCommit,
	]);

	await run(worktree, ["item", taskId, "2", "start"]);
	const secondCommit = commitFile(worktree, "src/second.ts", "second\n");
	await run(worktree, [
		"item",
		taskId,
		"2",
		"complete",
		"--commit",
		secondCommit,
	]);

	const state = JSON.parse(
		readFileSync(
			join(worktree, ".superharness", "tasks", taskId, "task.json"),
			"utf-8",
		),
	) as {
		tasks: Array<{ status: string; commit?: string; changed_paths?: string[] }>;
	};
	expect(state.tasks).toEqual([
		expect.objectContaining({
			status: "completed",
			commit: firstCommit,
			changed_paths: ["src/first.ts"],
		}),
		expect.objectContaining({
			status: "completed",
			commit: secondCommit,
			changed_paths: ["src/second.ts"],
		}),
		expect.objectContaining({
			status: "completed",
			commit: thirdCommit,
			changed_paths: ["src/third.ts"],
		}),
	]);

	await run(worktree, ["transition", taskId, "check"]);
	const checked = JSON.parse(
		readFileSync(
			join(worktree, ".superharness", "tasks", taskId, "task.json"),
			"utf-8",
		),
	) as { phase: string };
	expect(checked.phase).toBe("check");

	// review CLI 已移除：check 阶段由 skill 直派两轴子代理，CLI 只保留修复分组
	const groups = await runJson(worktree, [
		"group-findings",
		taskId,
		"--input",
		writeFindings(worktree, taskId, [
			{ id: "SPEC/F1", affectedTaskIds: [1] },
			{ id: "STD/F1", affectedTaskIds: [3] },
		]),
		"--json",
	]);
	expect(groups).toMatchObject({
		groups: [
			{ findingIds: ["SPEC/F1"], taskIds: [1] },
			{ findingIds: ["STD/F1"], taskIds: [3] },
		],
	});
});
