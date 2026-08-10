import { afterEach, describe, expect, it } from "vitest";
import { adaptForPlatform } from "../../../src/hooks/shared.js";

const originalArgv1 = process.argv[1];

afterEach(() => {
	process.argv[1] = originalArgv1;
});

describe("adaptForPlatform", () => {
	it("rewrites skill refs when the hook script runs from a .codex/ install", () => {
		process.argv[1] = "/proj/.codex/hooks/session-start.js";
		expect(adaptForPlatform("see /superharness:go")).toBe(
			"see superharness-go",
		);
	});

	it("rewrites skill refs when the hook script runs from a .cursor/ install", () => {
		process.argv[1] = "/proj/.cursor/hooks/session-start.js";
		expect(adaptForPlatform("superharness:qa")).toBe("superharness-qa");
	});

	it("rewrites skill refs when the hook script runs from a .qoder/ install", () => {
		process.argv[1] = "/proj/.qoder/hooks/session-start.js";
		expect(adaptForPlatform("superharness:qa")).toBe("superharness-qa");
	});

	it("returns content unchanged when the hook script runs from a .claude/ install", () => {
		process.argv[1] = "/proj/.claude/hooks/session-start.js";
		expect(adaptForPlatform("see /superharness:go")).toBe(
			"see /superharness:go",
		);
	});

	it("returns content unchanged when argv[1] matches no known platform directory", () => {
		process.argv[1] = "/some/other/path/vitest-worker.js";
		expect(adaptForPlatform("see /superharness:go")).toBe(
			"see /superharness:go",
		);
	});
});
