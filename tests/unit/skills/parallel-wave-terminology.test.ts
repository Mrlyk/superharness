import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const liveProtocolPaths = [
	"agents/implement.md",
	"skills/core/using-superharness/SKILL.md",
	"skills/implement/executing-plans/SKILL.md",
	"skills/implement/finishing-a-development-branch/SKILL.md",
	"skills/implement/go/SKILL.md",
	"skills/implement/subagent-driven-development/SKILL.md",
	"skills/implement/using-git-worktrees/SKILL.md",
	"skills/implement/writing-plans/SKILL.md",
	"skills/implement/reopen-task/SKILL.md",
	"templates/workflow.md.hbs",
];

function readRepoFile(path: string): string {
	return readFileSync(resolve(process.cwd(), path), "utf-8");
}

describe("parallel wave terminology", () => {
	it("defines the controller loop with item commands and wave verification", () => {
		const sdd = readRepoFile(
			"skills/implement/subagent-driven-development/SKILL.md",
		);
		const workflow = readRepoFile("templates/workflow.md.hbs");

		for (const text of [sdd, workflow]) {
			expect(text).toContain("task item {task-id} {n} start");
			expect(text).toContain("git commit --only");
		}
		expect(sdd).toContain("After each wave, run typecheck only");
		expect(workflow).toContain("波后只跑 typecheck");
		expect(sdd).not.toContain("rerun every focused verification");
		expect(workflow).not.toContain("波后重跑该波全部 focused verification");
	});

	it("keeps task, behavior slice, and tracer-bullet cycle at distinct levels", () => {
		const plans = readRepoFile("skills/implement/writing-plans/SKILL.md");

		expect(plans).toContain("task is the implementation and commit unit");
		expect(plans).toContain(
			"behavior slice is one observable scenario within a task",
		);
		expect(plans).toContain(
			"tested behavior slice's RED → GREEN cycle may be called a tracer bullet",
		);
		expect(plans).toContain("never a CLI, JSON, state, or scheduler field");
	});

	it("rejects retired batch scheduling vocabulary from live protocol surfaces", () => {
		const legacyTokens = [
			"task batch",
			"ready_to_integrate",
			"claimed source",
			"integration worktree",
			"batch verify",
			"write_set",
			"max_parallel_agents",
			"--capacity",
			"--repo",
		];
		const offenders = liveProtocolPaths.flatMap((path) => {
			const content = readRepoFile(path).toLowerCase();
			return legacyTokens
				.filter((token) => content.includes(token))
				.map((token) => `${path}: ${token}`);
		});

		expect(offenders).toEqual([]);
	});
});
