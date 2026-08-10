import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readSkill(path: string): string {
	return readFileSync(resolve(process.cwd(), path), "utf-8");
}

describe("review and QA finding repair grouping", () => {
	it("delegates deterministic groups to the task CLI and repairs independent groups together", () => {
		const fix = readSkill("skills/quality/fix/SKILL.md");
		expect(fix).toContain("AFFECTED_TASKS");
		expect(fix).toContain("superharness task group-findings {task}");
		expect(fix).toContain("Do not recalculate or change CLI groups");
		expect(fix).toContain("同一个 dispatch turn");
		expect(fix).toContain("focused TDD");
		expect(fix).toContain("focused verification");
		expect(fix).toContain("serially within that group");
	});

	it("keeps the max_fix_rounds anti-oscillation budget while sharing groups", () => {
		const fix = readSkill("skills/quality/fix/SKILL.md");
		expect(fix).toContain("max_fix_rounds");
		expect(fix).toContain(
			"QA and verification findings use this same grouping protocol",
		);
		expect(fix).not.toContain("FIX_DIFF");
		expect(fix).not.toContain("final integrated H1 revision");
	});

	it("records every independent fix group separately", () => {
		const fix = readSkill("skills/quality/fix/SKILL.md");
		expect(fix).toContain("--fix-group {group-id}");
	});

	it("aligns review-source repairs to one fix-diff recheck instead of a review CLI", () => {
		const fix = readSkill("skills/quality/fix/SKILL.md");
		expect(fix).toContain("review-source findings");
		expect(fix).not.toContain("task review");
		expect(fix).toContain("fix diff");
		expect(fix).toContain("复看");
	});

	it("shares one grouping protocol between fix and the two-axis review step", () => {
		const fix = readSkill("skills/quality/fix/SKILL.md");
		const sdd = readSkill(
			"skills/implement/subagent-driven-development/SKILL.md",
		);
		expect(fix).toContain("Shared Finding Group Protocol");
		expect(sdd).toContain("task group-findings");
		expect(sdd).not.toContain("Shared Finding Group Protocol");
	});
});
