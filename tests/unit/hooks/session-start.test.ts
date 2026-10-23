import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildContext } from "../../../src/hooks/session-start.js";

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
});
