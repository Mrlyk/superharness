import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	flatTaskWorktreePath,
	resolvePrimaryWorktree,
	resolveTaskWorktreePath,
} from "../../../src/utils/worktree-layout.js";

const tempDirs: string[] = [];

function runGit(repoDir: string, args: string[]): string {
	return String(
		execFileSync("git", args, { cwd: repoDir, encoding: "utf-8" }),
	).trim();
}

function makeRepository(): { primary: string; worktree: string } {
	const root = mkdtempSync(join(tmpdir(), "sh-worktree-layout-"));
	tempDirs.push(root);
	const primary = join(root, "repo");
	mkdirSync(primary);
	runGit(primary, ["init"]);
	runGit(primary, ["config", "user.email", "test@example.com"]);
	runGit(primary, ["config", "user.name", "Test User"]);
	writeFileSync(join(primary, "README.md"), "fixture\n");
	mkdirSync(join(primary, ".superharness"));
	writeFileSync(
		join(primary, ".superharness", "worktree.yaml"),
		"worktree_dir: .worktrees\n",
	);
	runGit(primary, ["add", "."]);
	runGit(primary, ["commit", "-m", "fixture"]);
	const worktree = join(primary, ".worktrees", "demo");
	mkdirSync(join(primary, ".worktrees"), { recursive: true });
	runGit(primary, ["worktree", "add", "-b", "superharness/demo", worktree]);
	return { primary, worktree };
}

afterEach(() => {
	for (const directory of tempDirs.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

describe("worktree layout", () => {
	it("resolves the flat task path from a linked worktree back to the primary checkout", () => {
		const { primary, worktree } = makeRepository();
		const primaryPath = realpathSync(primary);

		expect(resolvePrimaryWorktree(worktree)).toBe(primaryPath);
		expect(
			resolveTaskWorktreePath({ projectDir: worktree, taskId: "demo" }),
		).toBe(join(primaryPath, ".worktrees", "demo"));
		expect(flatTaskWorktreePath({ projectDir: worktree, taskId: "demo" })).toBe(
			join(primaryPath, ".worktrees", "demo"),
		);
	});

	it("treats a persisted worktree path as authoritative and honors an absolute root", () => {
		const { primary } = makeRepository();
		const absoluteRoot = join(primary, "..", "managed-worktrees");

		expect(
			resolveTaskWorktreePath({
				projectDir: primary,
				taskId: "demo",
				persistedWorktreePath: join(absoluteRoot, "legacy-demo"),
			}),
		).toBe(join(absoluteRoot, "legacy-demo"));

		writeFileSync(
			join(primary, ".superharness", "worktree.yaml"),
			`worktree_dir: ${absoluteRoot}\n`,
		);
		expect(
			resolveTaskWorktreePath({ projectDir: primary, taskId: "demo" }),
		).toBe(join(absoluteRoot, "demo"));
	});
});
