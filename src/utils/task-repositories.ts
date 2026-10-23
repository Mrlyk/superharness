import { resolve } from "node:path";
import type { TaskState } from "./task-store.js";

export interface TaskRepositoryEntry {
	path: string;
	url?: string;
	branch?: string;
	worktree_path?: string;
	base_sha?: string;
	primary?: boolean;
}

export interface TaskRepository extends TaskRepositoryEntry {
	id: string;
}

export function readTaskRepositories(
	state: TaskState,
	projectDir: string,
): TaskRepository[] {
	const repositories = state.repositories;
	if (!repositories) {
		return [{ id: "primary", path: projectDir, primary: true }];
	}

	const entries = Object.entries(repositories);
	const result: TaskRepository[] = entries.map(([id, entry]) => {
		const path = entry.path;
		if (typeof path !== "string" || path.length === 0) {
			throw new Error(`INVALID_TASK_REPOSITORY: ${id} missing path`);
		}
		const repository: TaskRepository = {
			id,
			path: resolve(projectDir, path),
		};
		if (typeof entry.url === "string") repository.url = entry.url;
		if (typeof entry.branch === "string") repository.branch = entry.branch;
		if (typeof entry.worktree_path === "string")
			repository.worktree_path = entry.worktree_path;
		if (typeof entry.base_sha === "string")
			repository.base_sha = entry.base_sha;
		if (entry.primary === true) repository.primary = true;
		return repository;
	});

	const primaryCount = result.filter((entry) => entry.primary).length;
	if (primaryCount !== 1) {
		throw new Error(
			`INVALID_TASK_REPOSITORIES: expected exactly one primary, found ${primaryCount}`,
		);
	}

	return result;
}

export function repositoryById(
	repositories: TaskRepository[],
	id: string,
): TaskRepository {
	const found = repositories.find((repository) => repository.id === id);
	if (!found) {
		const available = repositories
			.map((repository) => repository.id)
			.join(", ");
		throw new Error(`UNKNOWN_TASK_REPOSITORY: ${id} (available: ${available})`);
	}
	return found;
}

export function primaryRepository(
	repositories: TaskRepository[],
): TaskRepository {
	const found = repositories.find((repository) => repository.primary);
	if (!found) {
		throw new Error("INVALID_TASK_REPOSITORIES: no primary repository");
	}
	return found;
}
