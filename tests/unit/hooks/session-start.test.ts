import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEARN_RULES, buildContext } from "../../../src/hooks/session-start.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function makeLines(count: number): string {
	return Array.from({ length: count }, (_, i) => `line${i + 1}`).join("\n");
}

function setupFixtureProject(): string {
	const dir = makeTempDir();
	mkdirSync(join(dir, ".superharness", "spec", "guides"), {
		recursive: true,
	});
	writeFileSync(
		join(dir, ".superharness", "using-superharness.md"),
		`---\nname: using-superharness\n---\n${makeLines(60)}`,
	);
	writeFileSync(
		join(dir, ".superharness", "spec", "guides", "index.md"),
		"# Guide index\nSome guideline content.",
	);
	return dir;
}

describe("buildContext", () => {
	it("injects the complete guide body and the guidelines section", () => {
		const dir = setupFixtureProject();
		vi.stubEnv("CLAUDE_PROJECT_DIR", dir);
		const context = buildContext(dir);
		expect(context).toContain("line1");
		expect(context).toContain("line60");
		expect(context).not.toContain("name: using-superharness");
		expect(context).not.toContain("Full guide truncated");
		expect(context).toContain("<guidelines>");
		expect(context).toContain("Some guideline content.");
	});

	it("appends a workflow-note fallback when CLAUDE_PROJECT_DIR is empty", () => {
		const dir = setupFixtureProject();
		vi.stubEnv("CLAUDE_PROJECT_DIR", "");
		const context = buildContext(dir);
		expect(context).toContain("<workflow-note>");
	});

	it("does not append a workflow-note fallback when CLAUDE_PROJECT_DIR is set", () => {
		const dir = setupFixtureProject();
		vi.stubEnv("CLAUDE_PROJECT_DIR", dir);
		const context = buildContext(dir);
		expect(context).not.toContain("<workflow-note>");
	});

	it("does not inject task status even when an unfinished task exists", () => {
		const dir = setupFixtureProject();
		vi.stubEnv("CLAUDE_PROJECT_DIR", dir);
		const taskDir = ".superharness/tasks/07-06-x";
		mkdirSync(join(dir, taskDir), { recursive: true });
		writeFileSync(
			join(dir, taskDir, "task.json"),
			JSON.stringify({
				name: "x",
				title: "Do the thing",
				status: "in_progress",
				phase: "implement",
			}),
		);
		const context = buildContext(dir);
		expect(context).not.toContain("Unfinished task detected");
		expect(context).not.toContain("<task-status>");
	});
});

describe("learn rules injection", () => {
	it("includes signal types, confidence anchors and learn skill guidance", () => {
		const dir = setupFixtureProject();
		const context = buildContext(dir);
		expect(context).toContain("<learn-rules>");
		expect(context).toContain("learn:signal");
		expect(context).toContain("correction");
		expect(context).toContain("conflict");
		expect(context).toContain("convention");
		for (const confidence of ["0.3", "0.5", "0.7", "0.9"]) {
			expect(context).toContain(confidence);
		}
		expect(LEARN_RULES).toContain("superharness:learn");
		expect(LEARN_RULES).toContain('"ref":"<对应 user:prompt 的 ref>"');
		expect(LEARN_RULES).toContain("[LEARN PROMPT REF]");
	});

	it("omits learn rules when SUPERHARNESS_NO_LEARN=1", () => {
		const dir = setupFixtureProject();
		vi.stubEnv("SUPERHARNESS_NO_LEARN", "1");
		expect(buildContext(dir)).not.toContain("<learn-rules>");
	});

	it.each([".cursor"])(
		"omits learn rules on excluded platform %s",
		(platformDir) => {
			const dir = setupFixtureProject();
			const original = process.argv[1];
			process.argv[1] = `/repo/${platformDir}/hooks/session-start.js`;
			try {
				expect(buildContext(dir)).not.toContain("<learn-rules>");
			} finally {
				process.argv[1] = original;
			}
		},
	);
});
