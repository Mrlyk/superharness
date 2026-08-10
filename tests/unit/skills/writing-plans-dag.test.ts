import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repositoryRoot = join(
	dirname(fileURLToPath(import.meta.url)),
	"../../..",
);

function section(markdown: string, heading: string): string {
	const start = markdown.indexOf(heading);
	const rest = markdown.slice(start);
	return rest.slice(0, rest.search(/\n#{1,3} /));
}

it("requires validated DAG facts for every Full plan without a legacy fallback", () => {
	const skill = readFileSync(
		join(repositoryRoot, "skills/implement/writing-plans/SKILL.md"),
		"utf-8",
	);
	const reviewerPrompt = readFileSync(
		join(
			repositoryRoot,
			"skills/implement/writing-plans/plan-reviewer-prompt.md",
		),
		"utf-8",
	);
	const dagFacts = section(skill, "## Update Task Artifacts");
	for (const fact of [
		"depends_on",
		"focused_verification",
		"validateTaskDag",
	]) {
		expect(dagFacts).toContain(fact);
	}
	for (const removed of [
		"write_set",
		"resources",
		"consumes",
		"produces",
		"integration_verification",
	]) {
		expect(dagFacts).not.toContain(removed);
	}
	expect(dagFacts).toContain("Lite plans retain their serial task schema");
	expect(reviewerPrompt).toContain("DAG");
	expect(reviewerPrompt).toContain("`depends_on` and `focused_verification`");
	expect(reviewerPrompt).not.toContain("write set");
});
