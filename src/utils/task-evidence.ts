import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { readVerifiedRevisionSet } from "./revision-set.js";

export interface TaskEvidenceGit {
	run(args: string[], cwd: string): string;
}

export interface TaskEvidenceViolation {
	commit: string;
	path: string;
}

export interface TaskEvidenceResult {
	valid: boolean;
	verifiedHead: string | null;
	currentHead: string | null;
	checkedCommits: string[];
	violations: TaskEvidenceViolation[];
	reason: string | null;
}

const git: TaskEvidenceGit = {
	run(args, cwd) {
		return String(
			execFileSync("git", args, {
				cwd,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}),
		).trim();
	},
};

function isTaskId(value: string): boolean {
	return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value);
}

function invalid(
	reason: string,
	verifiedHead: string | null = null,
	currentHead: string | null = null,
): TaskEvidenceResult {
	return {
		valid: false,
		verifiedHead,
		currentHead,
		checkedCommits: [],
		violations: [],
		reason,
	};
}

function lines(value: string): string[] {
	return value.split("\n").filter(Boolean);
}

function allowedPaths(taskId: string): Set<string> {
	const taskDir = `.superharness/tasks/${taskId}`;
	return new Set(
		["task.json", "trace.jsonl", "verification.md"].map(
			(file) => `${taskDir}/${file}`,
		),
	);
}

export function validateTaskEvidence(
	projectDir: string,
	taskId: string,
	gitClient: TaskEvidenceGit = git,
): TaskEvidenceResult {
	if (!isTaskId(taskId)) return invalid(`Invalid task id: ${taskId}`);

	let verifiedHead: string;
	let currentHead: string;
	try {
		const revisionSet = readVerifiedRevisionSet(
			join(projectDir, ".superharness", "tasks", taskId),
		);
		verifiedHead = revisionSet.repositories[revisionSet.primary_repo].head;
		gitClient.run(
			["rev-parse", "--verify", `${verifiedHead}^{commit}`],
			projectDir,
		);
		currentHead = gitClient.run(["rev-parse", "HEAD"], projectDir);
		for (const [repositoryId, repository] of Object.entries(
			revisionSet.repositories,
		)) {
			if (repositoryId === revisionSet.primary_repo) continue;
			const repositoryDir = resolve(projectDir, repository.path);
			gitClient.run(
				["rev-parse", "--verify", `${repository.head}^{commit}`],
				repositoryDir,
			);
			if (
				gitClient.run(["rev-parse", "HEAD"], repositoryDir) !== repository.head
			)
				return invalid(
					`repository HEAD drift: ${repositoryId}`,
					verifiedHead,
					currentHead,
				);
		}
	} catch (error) {
		return invalid(error instanceof Error ? error.message : String(error));
	}

	try {
		const mergeBase = gitClient.run(
			["merge-base", verifiedHead, currentHead],
			projectDir,
		);
		if (mergeBase !== verifiedHead) {
			return invalid(
				"verified head is not an ancestor of HEAD",
				verifiedHead,
				currentHead,
			);
		}
		if (verifiedHead === currentHead) {
			return {
				valid: true,
				verifiedHead,
				currentHead,
				checkedCommits: [],
				violations: [],
				reason: null,
			};
		}

		const checkedCommits = lines(
			gitClient.run(
				[
					"rev-list",
					"--reverse",
					"--ancestry-path",
					`${verifiedHead}..${currentHead}`,
				],
				projectDir,
			),
		);
		const allowed = allowedPaths(taskId);
		const violations = checkedCommits.flatMap((commit) =>
			lines(
				gitClient.run(
					[
						"diff-tree",
						"-m",
						"--no-renames",
						"--no-commit-id",
						"--name-only",
						"-r",
						commit,
					],
					projectDir,
				),
			)
				.filter((path) => !allowed.has(path))
				.map((path) => ({ commit, path })),
		);
		return {
			valid: violations.length === 0,
			verifiedHead,
			currentHead,
			checkedCommits,
			violations,
			reason:
				violations.length === 0
					? null
					: "evidence chain contains disallowed paths",
		};
	} catch (error) {
		return invalid(
			error instanceof Error ? error.message : String(error),
			verifiedHead,
			currentHead,
		);
	}
}
