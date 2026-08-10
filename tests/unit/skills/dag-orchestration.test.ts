import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readRepoFile(relativePath: string): string {
	return readFileSync(resolve(process.cwd(), relativePath), "utf-8");
}

function section(markdown: string, heading: string): string {
	const start = markdown.indexOf(heading);
	const rest = markdown.slice(start);
	return rest.slice(0, rest.search(/\n#{2,3} /));
}

describe("Full shared-worktree orchestration contract", () => {
	it("runs inline Full work serially in dependency order without batch machinery", () => {
		const skill = readRepoFile("skills/implement/executing-plans/SKILL.md");
		const flow = section(skill, "## Execute Each Task");
		expect(flow).toContain(
			"superharness task item {task-id} {task-number} start",
		);
		expect(flow).toContain(
			"superharness task item {task-id} {task-number} complete --commit {full-sha}",
		);
		expect(flow).toContain("git commit --only");
		expect(flow).not.toContain("batch claim");
		expect(flow).not.toContain("integrate");
		expect(skill).toContain("depends_on");
	});

	it("routes Full to parallel dispatch in one shared worktree and keeps Lite serial", () => {
		const go = readRepoFile("skills/implement/go/SKILL.md");
		const full = section(go, "### Full Profile");
		const lite = section(go, "### Lite Profile");
		expect(full).toContain("shared task worktree");
		expect(full).toContain("dispatches independent implementers in parallel");
		expect(full).not.toContain("batch");
		expect(lite).toContain("task item {task-id} {task-number} start");
		expect(lite).toContain("It remains serial");
	});
});

describe("unified task worktree protocol", () => {
	it("creates the single task worktree through the CLI with persisted-path authority", () => {
		const skill = readRepoFile("skills/implement/using-git-worktrees/SKILL.md");
		const create = section(skill, "## Create");
		expect(create).toContain(
			"superharness task worktree create {task-id} --json",
		);
		expect(create).toContain("branch `superharness/{task-id}`");
		expect(create).toContain("persisted `worktree_path` is authoritative");
		expect(create).toContain("`reused: true`");
		expect(skill).not.toContain("--item");
		expect(skill).not.toContain("integration worktree");
		expect(skill).not.toContain("claimed source");
	});

	it("applies one baseline verification and one task-level prune to every profile", () => {
		const skill = readRepoFile("skills/implement/using-git-worktrees/SKILL.md");
		expect(skill).toContain("Full and Lite share the same worktree kind");
		expect(section(skill, "## Verify Baseline")).toContain("post_create");
		const cleanup = section(skill, "## Recovery and Cleanup");
		expect(cleanup).toContain(
			"superharness task worktree prune {task-id} --json",
		);
		expect(cleanup).not.toContain("--batch");
		expect(cleanup).toContain("Never reset or stash");
	});
});
