import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildAdditionalContext,
	claimSessionInjection,
	getSessionId,
	getSessionMarkerPath,
	hasInjectedSession,
	markSessionInjected,
	runHook,
} from "../../../src/hooks/qoder-user-prompt-submit.js";

const tempDirs: string[] = [];

function makeProject(): string {
	const directory = mkdtempSync(join(tmpdir(), "sh-qoder-runtime-"));
	tempDirs.push(directory);
	mkdirSync(join(directory, ".superharness", "spec", "guides"), {
		recursive: true,
	});
	writeFileSync(
		join(directory, ".superharness", "using-superharness.md"),
		"# Using Superharness\n\nUse capabilities.",
	);
	writeFileSync(
		join(directory, ".superharness", "spec", "guides", "index.md"),
		"# Guide\n",
	);
	return directory;
}

function makeStateDir(): string {
	const directory = mkdtempSync(join(tmpdir(), "sh-qoder-state-"));
	tempDirs.push(directory);
	vi.stubEnv("SUPERHARNESS_STATE_DIR", directory);
	return directory;
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const directory of tempDirs.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

describe("Qoder Runtime injection", () => {
	it("sanitizes and atomically claims session markers", () => {
		makeStateDir();
		expect(getSessionId({ session_id: "a/b c" })).toBe("abc");
		expect(claimSessionInjection("s1")).toBe(true);
		expect(claimSessionInjection("s1")).toBe(false);
		expect(hasInjectedSession("s1")).toBe(true);
		expect(existsSync(getSessionMarkerPath("s1"))).toBe(true);
	});

	it("injects the capability index once without workflow state", () => {
		const projectDir = makeProject();
		makeStateDir();
		const first = buildAdditionalContext(projectDir, { session_id: "s1" });
		markSessionInjected("s1");
		const later = buildAdditionalContext(projectDir, { session_id: "s1" });

		expect(first).toContain("<EXTREMELY_IMPORTANT>");
		expect(first).toContain("<guidelines>");
		expect(first).not.toContain("workflow-state");
		expect(later).toBe("");
	});

	it("records only a prompt ref and injects it with the first context", () => {
		const projectDir = makeProject();
		makeStateDir();
		const writes: string[] = [];

		runHook(
			{ cwd: projectDir, session_id: "s1", prompt: "private prompt" },
			{ write: (content) => writes.push(content) },
		);

		const entry = JSON.parse(
			readFileSync(join(projectDir, ".superharness", "trace.jsonl"), "utf-8"),
		) as Record<string, unknown>;
		expect(entry).toMatchObject({ event: "user:prompt" });
		expect(entry.ref).toMatch(/^prompt-/);
		expect(entry).not.toHaveProperty("detail");
		expect(writes).toHaveLength(1);
		expect(writes[0]).toContain(String(entry.ref));
		expect(writes[0]).not.toContain("private prompt");
	});

	it("injects only prompt refs after the capability index was sent", () => {
		const projectDir = makeProject();
		makeStateDir();
		const writes: string[] = [];
		for (const prompt of ["first", "second"]) {
			runHook(
				{ cwd: projectDir, session_id: "s1", prompt },
				{ write: (content) => writes.push(content) },
			);
		}

		expect(writes).toHaveLength(2);
		expect(writes[0]).toContain("<EXTREMELY_IMPORTANT>");
		expect(writes[1]).not.toContain("<EXTREMELY_IMPORTANT>");
		expect(writes[1]).toContain("[LEARN PROMPT REF]");
		expect(writes[1]).not.toContain("workflow-state");
	});

	it("rolls back a new marker when host output fails", () => {
		const projectDir = makeProject();
		makeStateDir();

		runHook(
			{ cwd: projectDir, session_id: "s1", prompt: "first" },
			{
				write: () => {
					throw new Error("write failed");
				},
			},
		);

		expect(hasInjectedSession("s1")).toBe(false);
	});
});
