import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import {
	primaryRepository,
	readTaskRepositories,
} from "./task-repositories.js";
import { readTaskRecord } from "./task-store.js";
import { resolvePrimaryWorktree } from "./worktree-layout.js";

export type PruneWorktreeStatus = "removed" | "preserved" | "already_absent";

export interface PruneTaskWorktreeInput {
	taskId: string;
}

export interface PruneTaskWorktreeResult {
	taskId: string;
	path: string;
	status: PruneWorktreeStatus;
	reason?: string;
}

interface RegisteredWorktree {
	path: string;
	head?: string;
	branch?: string;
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

function registeredWorktrees(repoDir: string): RegisteredWorktree[] {
	const blocks = git(repoDir, ["worktree", "list", "--porcelain"])
		.split("\n\n")
		.filter(Boolean);
	return blocks.map((block) => {
		const entry: RegisteredWorktree = { path: "" };
		for (const line of block.split("\n")) {
			if (line.startsWith("worktree ")) entry.path = line.slice(9);
			if (line.startsWith("HEAD ")) entry.head = line.slice(5);
			if (line.startsWith("branch ")) entry.branch = line.slice(7);
		}
		return entry;
	});
}

function preserve(
	taskId: string,
	path: string,
	reason: string,
): PruneTaskWorktreeResult {
	return { taskId, path, status: "preserved", reason };
}

export function pruneTaskWorktree(
	projectDir: string,
	input: PruneTaskWorktreeInput,
): PruneTaskWorktreeResult {
	const record = readTaskRecord(projectDir, input.taskId);
	const state = record.state;
	const primary = primaryRepository(readTaskRepositories(state, projectDir));
	const path =
		record.schemaVersion === 3
			? (primary.worktree_path ?? "")
			: typeof state.worktree_path === "string"
				? state.worktree_path
				: "";
	if (!path) return preserve(input.taskId, "", "MISSING_WORKTREE_PATH");
	const primaryDir = resolvePrimaryWorktree(projectDir);
	try {
		if (realpathSync(path) === primaryDir) {
			return preserve(input.taskId, path, "PRIMARY_WORKTREE");
		}
	} catch {
		// path 不存在时走 already_absent 分支。
	}
	if (!existsSync(path)) {
		return { taskId: input.taskId, path, status: "already_absent" };
	}
	let registered: RegisteredWorktree | undefined;
	try {
		const targetRealPath = realpathSync(path);
		registered = registeredWorktrees(primaryDir).find((candidate) => {
			try {
				return realpathSync(candidate.path) === targetRealPath;
			} catch {
				return false;
			}
		});
	} catch {
		return preserve(input.taskId, path, "UNREGISTERED_WORKTREE");
	}
	if (!registered) return preserve(input.taskId, path, "UNREGISTERED_WORKTREE");
	if (registered.branch !== `refs/heads/superharness/${input.taskId}`) {
		return preserve(input.taskId, path, "BRANCH_MISMATCH");
	}
	try {
		if (git(path, ["status", "--porcelain"]))
			return preserve(input.taskId, path, "DIRTY_WORKTREE");
		git(primaryDir, ["worktree", "remove", path]);
		return { taskId: input.taskId, path, status: "removed" };
	} catch {
		return preserve(input.taskId, path, "REMOVE_FAILED");
	}
}
