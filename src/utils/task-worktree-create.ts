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
import {
	primaryRepository,
	readTaskRepositories,
} from "./task-repositories.js";
import {
	type TaskState,
	readTaskState,
	taskPathFor,
	writeTaskState,
} from "./task-store.js";
import {
	readWorktreeDirectory,
	resolvePrimaryWorktree,
	resolveTaskWorktreePath,
} from "./worktree-layout.js";

export interface CreateTaskWorktreeInput {
	taskId: string;
}

export interface CreateTaskWorktreeRepositoryResult {
	id: string;
	path: string;
	branch: string;
	reused: boolean;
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
	repositories: CreateTaskWorktreeRepositoryResult[];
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

/**
 * 双写：主仓与 worktree 两份 task.json 都持有 worktree_path，hooks 靠它定位活动任务。
 * 多仓场景下同时把每个参与仓的 worktree_path 逐仓写回 task.repositories[id]。
 */
function writeBackWorktreePaths(input: {
	primaryDir: string;
	worktreePath: string;
	taskId: string;
	repositoryResults: CreateTaskWorktreeRepositoryResult[];
}): void {
	const primaryTaskPath = taskPathFor(input.primaryDir, input.taskId);
	const task = readTaskState(primaryTaskPath);
	if (task.repositories) {
		for (const result of input.repositoryResults) {
			const entry = task.repositories[result.id];
			if (entry) entry.worktree_path = result.path;
		}
	}
	if (task.schema_version !== 3) task.worktree_path = input.worktreePath;
	writeTaskState(primaryTaskPath, task);
	writeTaskState(taskPathFor(input.worktreePath, input.taskId), task);
}

/** 任一仓新建了 worktree，或已登记仓的 worktree_path 尚未落盘时，需要写回。 */
function needsWorktreePathWriteBack(
	state: TaskState,
	repositoryResults: CreateTaskWorktreeRepositoryResult[],
): boolean {
	if (repositoryResults.some((result) => !result.reused)) return true;
	if (!state.repositories) {
		return typeof state.worktree_path !== "string" || !state.worktree_path;
	}
	return repositoryResults.some((result) => {
		const entry = state.repositories?.[result.id];
		return entry !== undefined && typeof entry.worktree_path !== "string";
	});
}

interface RepoWorktreeOutcome extends CreateTaskWorktreeRepositoryResult {
	gitignoreUpdated: boolean;
	copied: string[];
	nodeModules: "symlinked" | "skipped";
}

/** 单仓的建/复用 worktree 逻辑，主仓与参与仓共用；copyState 控制是否复制 superharness 状态。 */
function ensureRepoWorktree(input: {
	id: string;
	repoDir: string;
	path: string;
	branch: string;
	copyState: boolean;
	taskId: string;
}): RepoWorktreeOutcome {
	const registered = findRegisteredWorktree(input.repoDir, input.path);
	if (registered) {
		const registeredBranch = registered.branch?.replace(/^refs\/heads\//, "");
		if (registeredBranch !== input.branch) {
			throw new Error(
				`WORKTREE_BRANCH_MISMATCH: ${input.id}: ${input.path} is on ${registeredBranch ?? "detached HEAD"}, expected ${input.branch}`,
			);
		}
		return {
			id: input.id,
			path: input.path,
			branch: registeredBranch ?? input.branch,
			reused: true,
			gitignoreUpdated: false,
			copied: [],
			nodeModules: "skipped",
		};
	}
	if (existsSync(input.path)) {
		throw new Error(`WORKTREE_PATH_OCCUPIED: ${input.id}: ${input.path}`);
	}
	const gitignoreUpdated = ensureWorktreePathIgnored(input.repoDir, input.path);
	addWorktree({
		repoDir: input.repoDir,
		path: input.path,
		branch: input.branch,
	});
	const copied = input.copyState
		? copyTaskState({
				primaryDir: input.repoDir,
				worktreePath: input.path,
				taskId: input.taskId,
			})
		: [];
	const nodeModules = linkNodeModules(input.repoDir, input.path);
	return {
		id: input.id,
		path: input.path,
		branch: input.branch,
		reused: false,
		gitignoreUpdated,
		copied,
		nodeModules,
	};
}

/** 参与仓 worktree 路径：读该仓自己的 worktree.yaml（缺省回落 .worktrees）。 */
function participantWorktreePath(repoDir: string, taskId: string): string {
	const configuredDir = readWorktreeDirectory(repoDir);
	const root = isAbsolute(configuredDir)
		? resolve(configuredDir)
		: resolve(repoDir, configuredDir);
	return join(root, taskId);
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
	const repositories = readTaskRepositories(state, projectDir);
	const primaryRepo = primaryRepository(repositories);
	const primaryDir = resolvePrimaryWorktree(primaryRepo.path);
	const persistedEntry = state.repositories?.[primaryRepo.id]?.worktree_path;
	const persisted =
		state.schema_version === 3
			? typeof persistedEntry === "string" && persistedEntry
				? persistedEntry
				: undefined
			: typeof state.worktree_path === "string" && state.worktree_path
				? state.worktree_path
				: undefined;
	const path = resolveTaskWorktreePath({
		projectDir: primaryRepo.path,
		taskId: input.taskId,
		persistedWorktreePath: persisted,
	});
	const branch = `superharness/${input.taskId}`;
	const runConfig = readWorktreeRunConfig(primaryDir);

	const repositoryResults: CreateTaskWorktreeRepositoryResult[] = [];
	const primaryOutcome = ensureRepoWorktree({
		id: primaryRepo.id,
		repoDir: primaryDir,
		path,
		branch,
		copyState: true,
		taskId: input.taskId,
	});
	repositoryResults.push({
		id: primaryOutcome.id,
		path: primaryOutcome.path,
		branch: primaryOutcome.branch,
		reused: primaryOutcome.reused,
	});

	for (const repo of repositories) {
		if (repo.id === primaryRepo.id) continue;
		const repoPath = participantWorktreePath(repo.path, input.taskId);
		try {
			const outcome = ensureRepoWorktree({
				id: repo.id,
				repoDir: repo.path,
				path: repoPath,
				branch,
				copyState: false,
				taskId: input.taskId,
			});
			repositoryResults.push({
				id: outcome.id,
				path: outcome.path,
				branch: outcome.branch,
				reused: outcome.reused,
			});
		} catch (error) {
			const succeededIds = repositoryResults
				.map((result) => result.id)
				.join(", ");
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(`${message} (already created: ${succeededIds})`);
		}
	}

	if (needsWorktreePathWriteBack(state, repositoryResults)) {
		writeBackWorktreePaths({
			primaryDir,
			worktreePath: primaryOutcome.path,
			taskId: input.taskId,
			repositoryResults,
		});
	}

	return {
		mode: "task",
		path: primaryOutcome.path,
		branch: primaryOutcome.branch,
		reused: primaryOutcome.reused,
		gitignore_updated: primaryOutcome.gitignoreUpdated,
		copied: primaryOutcome.copied,
		node_modules: primaryOutcome.nodeModules,
		post_create: runConfig.post_create,
		verify: runConfig.verify,
		repositories: repositoryResults,
	};
}
