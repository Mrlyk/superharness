import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
	closeSync,
	copyFileSync,
	existsSync,
	openSync,
	renameSync,
	rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface CommitPathsInput {
	projectDir: string;
	files: string[];
	message: string;
}

export interface CommitPathsResult {
	created: boolean;
	commit: string;
	files: string[];
}

interface GitContext {
	projectDir: string;
	index?: string;
}

function git(context: GitContext, args: string[]): string {
	return execFileSync("git", ["--literal-pathspecs", ...args], {
		cwd: context.projectDir,
		env: context.index
			? { ...process.env, GIT_INDEX_FILE: context.index }
			: process.env,
		encoding: "utf-8",
		stdio: ["ignore", "pipe", "pipe"],
	}).trim();
}

function hasStagedChanges(context: GitContext, files: string[]): boolean {
	const result = spawnSync(
		"git",
		[
			"--literal-pathspecs",
			"diff",
			"--cached",
			"--quiet",
			"HEAD",
			"--",
			...files,
		],
		{
			cwd: context.projectDir,
			env: { ...process.env, GIT_INDEX_FILE: context.index },
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	if (result.status === 0) return false;
	if (result.status === 1) return true;
	throw new Error(result.stderr || "Unable to inspect staged artifacts");
}

/** 使用独立索引完成提交，失败时原索引（含 intent-to-add 标志）保持原样。 */
export function commitPaths(input: CommitPathsInput): CommitPathsResult {
	const files = [...new Set(input.files)].sort();
	if (files.length === 0) throw new Error("No artifact paths selected");
	const index = resolve(
		input.projectDir,
		git(input, ["rev-parse", "--git-path", "index"]),
	);
	const lock = `${index}.lock`;
	const descriptor = openSync(lock, "wx", 0o600);
	const prefix = join(dirname(index), `superharness-index-${randomUUID()}`);
	const pending = { projectDir: input.projectDir, index: `${prefix}.commit` };
	const retained = {
		projectDir: input.projectDir,
		index: `${prefix}.retained`,
	};
	let originalHead: string | undefined;
	let committed: string | undefined;
	try {
		originalHead = git(input, ["rev-parse", "HEAD"]);
		git(pending, ["read-tree", originalHead]);
		git(pending, ["add", "--", ...files]);
		if (!hasStagedChanges(pending, files)) {
			return { created: false, commit: originalHead, files };
		}
		if (existsSync(index)) copyFileSync(index, retained.index);
		else git(retained, ["read-tree", "--empty"]);
		// 提交前验证新索引可生成；原索引的其他条目和标志完整保留。
		git(retained, [
			"reset",
			"--quiet",
			git(pending, ["write-tree"]),
			"--",
			...files,
		]);
		git(pending, ["commit", "--only", "-m", input.message, "--", ...files]);
		committed = git(input, ["rev-parse", "HEAD"]);
		git(retained, ["reset", "--quiet", committed, "--", ...files]);
		renameSync(retained.index, index);
		return { created: true, commit: committed, files };
	} catch (error) {
		if (committed && originalHead) {
			// 索引落盘失败时仅回退本次提交；比较当前引用，避免覆盖其他提交。
			git(input, ["update-ref", "HEAD", originalHead, committed]);
		}
		throw error;
	} finally {
		closeSync(descriptor);
		for (const path of [
			pending.index,
			`${pending.index}.lock`,
			retained.index,
			`${retained.index}.lock`,
			lock,
		]) {
			try {
				rmSync(path, { force: true });
			} catch {
				/* 清理失败不改写提交结果。 */
			}
		}
	}
}
