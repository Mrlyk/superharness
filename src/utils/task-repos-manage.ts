import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { repoNameFromUrl } from "../git/repo-clone.js";
import {
	type DiscoverDeps,
	discoverLocalRepo,
	normalizeRepoUrl,
} from "../git/repo-discover.js";
import { withTaskLock } from "./task-lock.js";
import { type TaskState, readTaskState, writeTaskState } from "./task-store.js";

export class MultipleRepoCandidatesError extends Error {
	candidates: string[];

	constructor(candidates: string[]) {
		super(
			`发现多个候选仓库路径，请使用 --path 指定：\n${candidates.join("\n")}`,
		);
		this.name = "MultipleRepoCandidatesError";
		this.candidates = candidates;
	}
}

export interface AddTaskRepositoryDeps extends DiscoverDeps {
	clone?: (input: { url: string; dest: string }) => void;
}

export interface AddTaskRepositoryInput {
	projectDir: string;
	taskId: string;
	url: string;
	path?: string;
	deps?: AddTaskRepositoryDeps;
}

export interface ReposAddResult {
	id: string;
	path: string;
	source: "existing" | "cloned";
	candidates?: string[];
	changed?: boolean;
}

function validateTaskId(taskId: string): void {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(taskId)) {
		throw new Error(`Invalid task id: ${taskId}`);
	}
}

function taskPathFor(projectDir: string, taskId: string): string {
	validateTaskId(taskId);
	return join(projectDir, ".superharness", "tasks", taskId, "task.json");
}

function defaultExecGit(args: string[], cwd: string): string {
	return String(
		execFileSync("git", args, {
			cwd,
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "ignore"],
		}),
	).trim();
}

function defaultClone(input: { url: string; dest: string }): void {
	execFileSync("git", ["clone", input.url, input.dest], { stdio: "inherit" });
}

function assertWritableTask(state: TaskState, taskId: string): void {
	if (state.schema_version !== 3) {
		throw new Error(`LEGACY_TASK_READ_ONLY: ${taskId}`);
	}
}

interface ResolvedRepo {
	path: string;
	source: "existing" | "cloned";
}

function resolveExplicitPath(
	input: AddTaskRepositoryInput,
	execGit: (args: string[], cwd: string) => string,
): ResolvedRepo {
	const explicitPath = resolve(input.projectDir, input.path as string);
	let remote: string;
	try {
		remote = execGit(["remote", "get-url", "origin"], explicitPath);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(
			`--path 指向的路径不是可用的 git 仓库：${explicitPath}（${detail}）`,
		);
	}
	if (normalizeRepoUrl(remote) !== normalizeRepoUrl(input.url)) {
		throw new Error(
			`--path 指向的仓库 remote 与目标 url 不匹配：${explicitPath}`,
		);
	}
	return { path: explicitPath, source: "existing" };
}

function resolveByDiscoverOrClone(
	input: AddTaskRepositoryInput,
	repoName: string,
): ResolvedRepo {
	const candidates = discoverLocalRepo({
		url: input.url,
		primaryParent: dirname(input.projectDir),
		deps: input.deps,
	});
	if (candidates.length > 1) throw new MultipleRepoCandidatesError(candidates);
	if (candidates.length === 1)
		return { path: candidates[0], source: "existing" };

	const dest = join(dirname(input.projectDir), repoName);
	const clone = input.deps?.clone ?? defaultClone;
	try {
		clone({ url: input.url, dest });
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(`clone 失败，可使用 --path 提供本机路径：${detail}`);
	}
	return { path: dest, source: "cloned" };
}

function resolveRepoLocation(
	input: AddTaskRepositoryInput,
	repoName: string,
	execGit: (args: string[], cwd: string) => string,
): ResolvedRepo {
	if (input.path) return resolveExplicitPath(input, execGit);
	return resolveByDiscoverOrClone(input, repoName);
}

/** 参与仓发现-or-克隆：唯一命中登记、多候选报错等待 --path、无候选完整 clone、显式 --path 校验 remote、幂等重复 add。 */
export async function addTaskRepository(
	input: AddTaskRepositoryInput,
): Promise<ReposAddResult> {
	validateTaskId(input.taskId);
	const taskPath = taskPathFor(input.projectDir, input.taskId);

	const preState = readTaskState(taskPath);
	assertWritableTask(preState, input.taskId);

	const repoName = repoNameFromUrl(input.url);
	const id = repoName;
	const execGit = input.deps?.execGit ?? defaultExecGit;

	const { path, source } = resolveRepoLocation(input, repoName, execGit);
	const baseSha = execGit(["rev-parse", "HEAD"], path);

	return withTaskLock(taskPath, () => {
		const state = readTaskState(taskPath);
		assertWritableTask(state, input.taskId);

		const repositories: Record<string, Record<string, unknown>> = {
			...(state.repositories ?? {}),
		};

		if (Object.keys(repositories).length === 0) {
			repositories.primary = {
				path: ".",
				primary: true,
			};
		}

		const existing = repositories[id];
		if (
			existing &&
			typeof existing.path === "string" &&
			typeof existing.url === "string" &&
			resolve(input.projectDir, existing.path) === path &&
			normalizeRepoUrl(existing.url) === normalizeRepoUrl(input.url)
		) {
			return { id, path, source: "existing", changed: false };
		}

		repositories[id] = { url: input.url, path, base_sha: baseSha };
		state.repositories = repositories;
		state.updated_at = new Date().toISOString();
		writeTaskState(taskPath, state);

		return { id, path, source, changed: true };
	});
}
