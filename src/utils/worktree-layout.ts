import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";

export interface WorktreeLocationInput {
	projectDir: string;
	taskId: string;
	persistedWorktreePath?: string;
}

interface WorktreeConfig {
	worktree_dir?: unknown;
}

export function resolvePrimaryWorktree(repoDir: string): string {
	try {
		const output = String(
			execFileSync("git", ["worktree", "list", "--porcelain"], {
				cwd: repoDir,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}),
		);
		const primary = output
			.split("\n")
			.find((line) => line.startsWith("worktree "))
			?.slice("worktree ".length);
		if (!primary) throw new Error("PRIMARY_WORKTREE_NOT_FOUND");
		return realpathSync(primary);
	} catch {
		throw new Error(`Unable to resolve primary worktree: ${repoDir}`);
	}
}

export function readWorktreeDirectory(primaryProjectDir: string): string {
	const configPath = join(primaryProjectDir, ".superharness", "worktree.yaml");
	if (!existsSync(configPath)) return ".worktrees";
	try {
		const config = parseYaml(
			readFileSync(configPath, "utf-8"),
		) as WorktreeConfig;
		return typeof config?.worktree_dir === "string" &&
			config.worktree_dir.trim()
			? config.worktree_dir.trim()
			: ".worktrees";
	} catch {
		return ".worktrees";
	}
}

function resolveWorktreeRoot(
	primaryRepoDir: string,
	configuredDir: string,
): string {
	return isAbsolute(configuredDir)
		? resolve(configuredDir)
		: resolve(primaryRepoDir, configuredDir);
}

export function flatTaskWorktreePath(input: WorktreeLocationInput): string {
	const primary = resolvePrimaryWorktree(input.projectDir);
	const configuredDir = readWorktreeDirectory(primary);
	return join(resolveWorktreeRoot(primary, configuredDir), input.taskId);
}

export function resolveTaskWorktreePath(input: WorktreeLocationInput): string {
	return input.persistedWorktreePath
		? resolve(input.persistedWorktreePath)
		: flatTaskWorktreePath(input);
}
