import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function repoPath(relativePath: string): string {
	return resolve(process.cwd(), relativePath);
}

function readRepoFile(relativePath: string): string {
	return readFileSync(repoPath(relativePath), "utf-8");
}

function tableGroup(markdown: string, start: string, end: string): string {
	return markdown.slice(markdown.indexOf(start), markdown.indexOf(end));
}

describe("canonical skill category layout", () => {
	it("places workflow skills in their canonical categories", () => {
		for (const path of [
			"skills/implement/using-worktrees/SKILL.md",
			"skills/quality/systematic-debugging/SKILL.md",
			"skills/quality/systematic-debugging/root-cause-tracing.md",
		]) {
			expect(existsSync(repoPath(path)), `${path} should exist`).toBe(true);
		}

		for (const path of [
			"skills/delivery/using-worktrees/SKILL.md",
			"skills/implement/systematic-debugging/SKILL.md",
			"skills/implement/systematic-debugging/root-cause-tracing.md",
		]) {
			expect(existsSync(repoPath(path)), `${path} should not exist`).toBe(
				false,
			);
		}
	});

	it("documents the canonical workflow skill categories", () => {
		const implement = readRepoFile("skills/implement/README.md");
		const quality = readRepoFile("skills/quality/README.md");
		const delivery = readRepoFile("skills/delivery/README.md");
		expect(implement).toContain("`using-worktrees`");
		expect(implement).not.toContain("`systematic-debugging`");
		expect(quality).toContain("`systematic-debugging`");
		expect(delivery).not.toContain("`using-worktrees`");
		expect(delivery).toContain("交付材料能力");

		const rootReadme = readRepoFile("README.md");
		const implementGroup = tableGroup(
			rootReadme,
			"| Implementation and isolation",
			"| Review and diagnosis",
		);
		const qualityGroup = tableGroup(
			rootReadme,
			"| Review and diagnosis",
			"| Page and component testing",
		);
		const deliveryGroup = tableGroup(
			rootReadme,
			"| Explanation and handoff",
			"| Project context and continuity",
		);
		expect(implementGroup).toContain("`using-worktrees`");
		expect(implementGroup).not.toContain("`systematic-debugging`");
		expect(qualityGroup).toContain("`systematic-debugging`");
		expect(deliveryGroup).not.toContain("`using-worktrees`");

		const agents = readRepoFile("AGENTS.md");
		expect(agents).toContain(
			"implement/    # Planning, implementation, verification, and completion",
		);
		expect(agents).toContain(
			"quality/      # Debugging, E2E generation, QA, verification, and fixes",
		);
		expect(agents).toContain(
			"delivery/     # Developer and tester handoff artifacts",
		);
	});
});
