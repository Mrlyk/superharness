import { describe, expect, it } from "vitest";
import { rewriteSkillRefs } from "../../../src/utils/skill-refs.js";

describe("rewriteSkillRefs", () => {
	it("rewrites a leading-slash skill reference to prefixed form", () => {
		expect(rewriteSkillRefs("/superharness:go")).toBe("superharness-go");
	});

	it("rewrites a bare superharness: reference to prefixed form", () => {
		expect(rewriteSkillRefs("superharness:qa")).toBe("superharness-qa");
	});

	it("rewrites multiple references within a larger string", () => {
		const input = "Use /superharness:go then superharness:qa to finish.";
		expect(rewriteSkillRefs(input)).toBe(
			"Use superharness-go then superharness-qa to finish.",
		);
	});

	it("does not touch a bare CLI-style reference such as 'qa'", () => {
		expect(rewriteSkillRefs("run qa now")).toBe("run qa now");
	});

	it("does not touch a bare CLI-style reference such as 'superharness qa'", () => {
		expect(rewriteSkillRefs("run superharness qa now")).toBe(
			"run superharness qa now",
		);
	});
});
