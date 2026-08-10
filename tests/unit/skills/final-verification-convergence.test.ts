import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readSkill(path: string): string {
	return readFileSync(resolve(process.cwd(), path), "utf-8");
}

function section(markdown: string, heading: string): string {
	const start = markdown.indexOf(heading);
	const rest = markdown.slice(start);
	return rest.slice(0, rest.search(/\n#{2,3} /));
}

describe("final verification convergence", () => {
	it("keeps the single-repo verification schema without speculative multi-repo fields", () => {
		const finishing = readSkill(
			"skills/implement/finishing-a-development-branch/SKILL.md",
		);
		expect(finishing).toContain("Verified Implementation HEAD");
		expect(finishing).toContain("## Final Review");
		expect(finishing).not.toContain("Verified Repository Heads");
		expect(finishing).not.toContain("RevisionSet");
	});

	it("keeps verification-before-completion free of the workflow gate contract", () => {
		const skill = readSkill(
			"skills/implement/verification-before-completion/SKILL.md",
		);
		expect(skill).toContain("superharness:finishing-a-development-branch");
		expect(skill).not.toContain("Verified Repository Heads");
		expect(skill).not.toContain("## Commands");
	});

	it("assigns focused, wave, and full gates to distinct owners", () => {
		const sdd = readSkill(
			"skills/implement/subagent-driven-development/SKILL.md",
		);
		const finishing = readSkill(
			"skills/implement/finishing-a-development-branch/SKILL.md",
		);
		expect(sdd).toContain("you own verification between waves");
		expect(sdd).toContain("run typecheck only");
		expect(sdd).not.toContain("rerun every focused verification from the wave");
		expect(sdd).not.toContain(
			"rerun every completed task's focused verification",
		);
		expect(finishing).toContain("full non-E2E gate");
		expect(finishing).toContain("deduplicated");
	});

	it("gates completion on session review discipline instead of a review CLI", () => {
		const finishing = readSkill(
			"skills/implement/finishing-a-development-branch/SKILL.md",
		);
		expect(finishing).not.toContain("task review");
		expect(finishing).toContain("reviewed HEAD");
		expect(finishing).toContain("fix-diff recheck");
		expect(finishing).toContain("effective HEAD");
		expect(finishing).not.toContain("EffectiveReviewResult");
		expect(finishing).not.toContain("WHOLE_TASK");
	});

	it("runs the two-axis review by direct dispatch with a deterministic preflight", () => {
		const sdd = readSkill(
			"skills/implement/subagent-driven-development/SKILL.md",
		);
		const flow = section(sdd, "## Final Check");
		expect(flow).not.toContain("task review");
		expect(flow).toContain("12000");
		expect(flow).toContain("Spec axis");
		expect(flow).toContain("Standards axis");
		expect(flow).toContain("Speculative Generality");
		expect(flow).toContain("400 words");
		expect(flow).toContain("reviewed HEAD");
		expect(flow).toContain("fix-diff recheck");
		expect(flow).toContain("group-findings");
		expect(flow).not.toContain("replay");
		expect(flow).not.toContain("sharded");
	});

	it("cleans up the single task worktree only after a delivery decision", () => {
		const finishing = readSkill(
			"skills/implement/finishing-a-development-branch/SKILL.md",
		);
		expect(finishing).toContain("Cleanup Task Worktree");
		expect(finishing).not.toContain("--batch");
		expect(finishing).not.toContain("integration worktree");
	});

	it("keeps the five-field implementer contract and dispatch/recovery guardrails", () => {
		const sdd = readSkill(
			"skills/implement/subagent-driven-development/SKILL.md",
		);
		const prompt = readSkill(
			"skills/implement/subagent-driven-development/implementer-prompt.md",
		);
		expect(sdd).toContain("five-field result");
		expect(sdd).toContain("task validate");
		expect(sdd).toContain("task item {task-id} {n} start");
		expect(sdd).toContain("task item {task-id} {n} complete --commit");
		expect(sdd).not.toContain("task batch");
		expect(sdd).not.toContain("integrate");
		expect(sdd).toContain("Never reset or stash");
		expect(sdd).not.toContain("DONE_WITH_CONCERNS");
		expect(prompt).toContain("STATUS: DONE | NEEDS_CONTEXT | BLOCKED");
		expect(prompt).not.toContain("DONE_WITH_CONCERNS");
		const implementAgent = readSkill("agents/implement.md");
		expect(implementAgent).toContain("STATUS: DONE | NEEDS_CONTEXT | BLOCKED");
		expect(implementAgent).not.toContain("DONE_WITH_CONCERNS");
		expect(readSkill("agents/debug.md")).not.toContain("DONE_WITH_CONCERNS");
	});
});
