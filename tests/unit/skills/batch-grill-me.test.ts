import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readSkill(): string {
	return readFileSync(
		resolve(process.cwd(), "skills/requirements/batch-grill-me/SKILL.md"),
		"utf-8",
	);
}

describe("batch-grill-me question contract", () => {
	it("formats every frontier question with a title and recommendation", () => {
		const skill = readSkill();

		expect(skill).toContain("Each question must use this format:");
		expect(skill).toContain("**Q1** - **<question title>**:");
		expect(skill).toContain(
			"**Recommended answer:** <your recommended answer>",
		);
	});
});
