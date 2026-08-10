import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readRepoFile(relativePath: string): string {
	return readFileSync(
		fileURLToPath(new URL(`../../../${relativePath}`, import.meta.url)),
		"utf-8",
	);
}

describe("review observations", () => {
	it("retains one global final-gate observation pair and drops per-repository observations", () => {
		const finishing = readRepoFile(
			"skills/implement/finishing-a-development-branch/SKILL.md",
		);
		expect(finishing).toContain("verification-start --detail full");
		expect(finishing).toContain("verification-pass");
		expect(finishing).toContain("verification-fail --detail");
		expect(finishing).not.toContain("verification-start --repository");
		expect(finishing).not.toContain("verification-pass --repository");
		expect(finishing).not.toContain("verification-fail --repository");
	});

	it("keeps SDD free of the review CLI and of manual review observe instructions", () => {
		const sdd = readRepoFile(
			"skills/implement/subagent-driven-development/SKILL.md",
		);
		expect(sdd).not.toContain("task review");
		expect(sdd).not.toContain("task observe {task-id} review-start");
		expect(sdd).not.toContain("task observe {task-id} review-pass");
		expect(sdd).not.toContain("task observe {task-id} review-fail");
	});

	it("reports N implementers and one two-axis review at the go entry point", () => {
		expect(readRepoFile("skills/implement/go/SKILL.md")).toContain(
			"N implementers + 1 two-axis review",
		);
		expect(
			readRepoFile("skills/implement/subagent-driven-development/SKILL.md"),
		).toContain("two-axis review");
		expect(readRepoFile("skills/implement/executing-plans/SKILL.md")).toContain(
			"superharness:subagent-driven-development",
		);
	});
});
