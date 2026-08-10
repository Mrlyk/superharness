import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	symlinkSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { readTaskState, taskPathFor, writeTaskState } from "./task-store.js";
import {
	resolvePrimaryWorktree,
	resolveTaskWorktreePath,
} from "./worktree-layout.js";

export interface CreateTaskWorktreeInput {
	taskId: string;
}

export interface CreateTaskWorktreeResult {
	mode: "task";
	path: string;
	branch: string;
	reused: boolean;
	gitignore_updated: boolean;
	copied: string[];
	node_modules: "symlinked" | "skipped";
	post_create: string[];
	verify: string[];
}

function git(repoDir: string, args: string[]): string {
	return String(
		execFileSync("git", args, {
			cwd: repoDir,
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "pipe"],
		}),
	).trim();
}

interface RegisteredWorktree {
	path: string;
	head?: string;
	branch?: string;
}

function findRegisteredWorktree(
	repoDir: string,
	path: string,
): RegisteredWorktree | undefined {
	let target: string;
	try {
		target = realpathSync(path);
	} catch {
		return undefined;
	}
	const blocks = git(repoDir, ["worktree", "list", "--porcelain"])
		.split("\n\n")
		.filter(Boolean);
	for (const block of blocks) {
		const entry: RegisteredWorktree = { path: "" };
		for (const line of block.split("\n")) {
			if (line.startsWith("worktree ")) entry.path = line.slice(9);
			if (line.startsWith("HEAD ")) entry.head = line.slice(5);
			if (line.startsWith("branch ")) entry.branch = line.slice(7);
		}
		try {
			if (entry.path && realpathSync(entry.path) === target) return entry;
		} catch {}
	}
	return undefined;
}

function branchExists(repoDir: string, branch: string): boolean {
	try {
		git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
		return true;
	} catch {
		return false;
	}
}

/** worktree 落在仓库内且未被 ignore 时补 .gitignore，返回是否有改动。 */
function ensureWorktreePathIgnored(primaryDir: string, path: string): boolean {
	const rel = relative(primaryDir, path);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
	try {
		git(primaryDir, ["check-ignore", "-q", rel]);
		return false;
	} catch {}
	const firstSegment = rel.split(sep)[0];
	appendFileSync(join(primaryDir, ".gitignore"), `\n${firstSegment}/\n`);
	return true;
}

function addWorktree(input: {
	repoDir: string;
	path: string;
	branch: string;
}): void {
	mkdirSync(resolve(input.path, ".."), { recursive: true });
	if (branchExists(input.repoDir, input.branch)) {
		git(input.repoDir, ["worktree", "add", input.path, input.branch]);
		return;
	}
	git(input.repoDir, ["worktree", "add", input.path, "-b", input.branch]);
}

interface WorktreeRunConfig {
	post_create: string[];
	verify: string[];
}

function readWorktreeRunConfig(primaryDir: string): WorktreeRunConfig {
	const configPath = join(primaryDir, ".superharness", "worktree.yaml");
	const empty: WorktreeRunConfig = { post_create: [], verify: [] };
	if (!existsSync(configPath)) return empty;
	try {
		const config = parseYaml(readFileSync(configPath, "utf-8")) as Record<
			string,
			unknown
		>;
		const strings = (value: unknown): string[] =>
			Array.isArray(value)
				? value.filter((item): item is string => typeof item === "string")
				: [];
		return {
			post_create: strings(config?.post_create),
			verify: strings(config?.verify),
		};
	} catch {
		return empty;
	}
}

const STATE_COPY_ENTRIES = [
	join(".superharness", "spec"),
	join(".superharness", "config.yaml"),
	join(".superharness", "workflow.md"),
	join(".superharness", "worktree.yaml"),
];

function copyTaskState(input: {
	primaryDir: string;
	worktreePath: string;
	taskId: string;
}): string[] {
	const copied: string[] = [];
	for (const entry of STATE_COPY_ENTRIES) {
		const source = join(input.primaryDir, entry);
		if (!existsSync(source)) continue;
		const destination = join(input.worktreePath, entry);
		mkdirSync(resolve(destination, ".."), { recursive: true });
		cpSync(source, destination, { recursive: true });
		copied.push(entry);
	}
	const relTaskDir = join(".superharness", "tasks", input.taskId);
	const source = join(input.primaryDir, relTaskDir);
	const destination = join(input.worktreePath, relTaskDir);
	mkdirSync(resolve(destination, ".."), { recursive: true });
	cpSync(source, destination, { recursive: true });
	copied.push(relTaskDir);
	return copied;
}

/** 双写：主仓与 worktree 两份 task.json 都持有 worktree_path，hooks 靠它定位活动任务。 */
function writeBackWorktreePath(input: {
	primaryDir: string;
	worktreePath: string;
	taskId: string;
}): void {
	const primaryTaskPath = taskPathFor(input.primaryDir, input.taskId);
	const task = readTaskState(primaryTaskPath);
	task.worktree_path = input.worktreePath;
	writeTaskState(primaryTaskPath, task);
	writeTaskState(taskPathFor(input.worktreePath, input.taskId), task);
}

function linkNodeModules(
	primaryDir: string,
	worktreePath: string,
): "symlinked" | "skipped" {
	const target = join(primaryDir, "node_modules");
	const link = join(worktreePath, "node_modules");
	if (
		!existsSync(join(worktreePath, "package.json")) ||
		!existsSync(target) ||
		existsSync(link)
	) {
		return "skipped";
	}
	symlinkSync(target, link, "dir");
	return "symlinked";
}

export function createTaskWorktree(
	projectDir: string,
	input: CreateTaskWorktreeInput,
): CreateTaskWorktreeResult {
	const state = readTaskState(taskPathFor(projectDir, input.taskId));
	const primaryDir = resolvePrimaryWorktree(projectDir);
	const persisted =
		typeof state.worktree_path === "string" && state.worktree_path
			? state.worktree_path
			: undefined;
	const path = resolveTaskWorktreePath({
		projectDir,
		taskId: input.taskId,
		persistedWorktreePath: persisted,
	});
	const branch = `superharness/${input.taskId}`;
	const runConfig = readWorktreeRunConfig(primaryDir);
	const base: Omit<CreateTaskWorktreeResult, "reused" | "gitignore_updated"> = {
		mode: "task",
		path,
		branch,
		copied: [],
		node_modules: "skipped",
		post_create: runConfig.post_create,
		verify: runConfig.verify,
	};
	const registered = findRegisteredWorktree(primaryDir, path);
	if (registered) {
		const registeredBranch = registered.branch?.replace(/^refs\/heads\//, "");
		if (registeredBranch !== branch) {
			throw new Error(
				`WORKTREE_BRANCH_MISMATCH: ${path} is on ${registeredBranch ?? "detached HEAD"}, expected ${branch}`,
			);
		}
		return {
			...base,
			branch: registeredBranch,
			reused: true,
			gitignore_updated: false,
		};
	}
	if (existsSync(path)) throw new Error(`WORKTREE_PATH_OCCUPIED: ${path}`);
	const gitignoreUpdated = ensureWorktreePathIgnored(primaryDir, path);
	addWorktree({ repoDir: primaryDir, path, branch });
	const copied = copyTaskState({
		primaryDir,
		worktreePath: path,
		taskId: input.taskId,
	});
	writeBackWorktreePath({
		primaryDir,
		worktreePath: path,
		taskId: input.taskId,
	});
	return {
		...base,
		copied,
		node_modules: linkNodeModules(primaryDir, path),
		reused: false,
		gitignore_updated: gitignoreUpdated,
	};
}
