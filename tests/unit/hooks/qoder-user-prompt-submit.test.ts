import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildAdditionalContext,
	buildOutput,
	claimSessionInjection,
	getSessionId,
	getSessionMarkerPath,
	getStateDir,
	hasInjectedSession,
	markSessionInjected,
	runHook,
} from "../../../src/hooks/qoder-user-prompt-submit.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-qoder-hook-"));
	tempDirs.push(dir);
	return dir;
}

function setupProject(): string {
	const dir = makeTempDir();
	mkdirSync(join(dir, ".superharness", "spec", "guides"), { recursive: true });
	mkdirSync(join(dir, ".superharness", "tasks", "07-06-qoder"), {
		recursive: true,
	});
	writeFileSync(
		join(dir, ".superharness", "using-superharness.md"),
		"# Using Superharness\n\nUse skills.",
	);
	writeFileSync(
		join(dir, ".superharness", "spec", "guides", "index.md"),
		"# Project Guides\n\n- Follow project conventions.",
	);
	writeFileSync(
		join(dir, ".superharness", "tasks", ".current-task"),
		".superharness/tasks/07-06-qoder",
	);
	writeFileSync(
		join(dir, ".superharness", "tasks", "07-06-qoder", "task.json"),
		JSON.stringify({
			name: "qoder",
			status: "planning",
			phase: "plan",
			sprint: { current: 0, total: 5 },
		}),
	);
	writeFileSync(
		join(dir, ".superharness", "workflow.md"),
		"# Workflow\n<!-- [superharness-managed:workflow-states:start] -->\n<!-- [workflow-state:plan]\n当前阶段: 计划编写\n- [required] plan task\n-->\n<!-- [superharness-managed:workflow-states:end] -->\n",
	);
	return dir;
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("getSessionId", () => {
	it("reads session_id when it is a non-empty string", () => {
		expect(getSessionId({ session_id: "abc" })).toBe("abc");
	});

	it("sanitizes session_id like the 0.9.0 hook", () => {
		expect(getSessionId({ session_id: "session/with slash" })).toBe(
			"sessionwithslash",
		);
	});

	it("returns null for missing or non-string session_id", () => {
		expect(getSessionId({})).toBeNull();
		expect(getSessionId({ session_id: 123 })).toBeNull();
		expect(getSessionId({ session_id: "///" })).toBeNull();
	});
});

describe("session marker", () => {
	it("uses SUPERHARNESS_STATE_DIR and a sanitized marker filename", () => {
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		expect(getStateDir()).toBe(stateDir);
		expect(getSessionMarkerPath("session/with slash")).toBe(
			join(stateDir, "sessionwithslash.qoder-prompt-injected"),
		);
	});

	it("falls back to ~/.superharness/state when env is absent", () => {
		vi.unstubAllEnvs();
		expect(getStateDir()).toBe(join(homedir(), ".superharness", "state"));
	});

	it("tracks injected sessions by session_id", () => {
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		expect(hasInjectedSession("s1")).toBe(false);
		markSessionInjected("s1");
		expect(hasInjectedSession("s1")).toBe(true);
		const marker = readFileSync(getSessionMarkerPath("s1"), "utf-8").trim();
		expect(existsSync(getSessionMarkerPath("s1"))).toBe(true);
		expect(Number.isNaN(Date.parse(marker))).toBe(false);
	});

	it("claims a session marker atomically only once", () => {
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		expect(claimSessionInjection("s1")).toBe(true);
		expect(claimSessionInjection("s1")).toBe(false);
		expect(hasInjectedSession("s1")).toBe(true);
	});

	it("does not mark anything when session_id is missing", () => {
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		expect(hasInjectedSession(null)).toBe(false);
		expect(() => markSessionInjected(null)).not.toThrow();
		expect(existsSync(stateDir)).toBe(true);
		expect(readdirSync(stateDir)).toHaveLength(0);
	});
});

describe("buildAdditionalContext", () => {
	it("includes session-start context and workflow breadcrumb on first session prompt", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		const context = buildAdditionalContext(dir, { cwd: dir, session_id: "s1" });
		expect(context).toContain("<EXTREMELY_IMPORTANT>");
		expect(context).toContain("<guidelines>");
		expect(context).toContain("[superharness workflow-state] Phase: plan");
	});

	it("includes only workflow breadcrumb after the same session was marked injected", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		markSessionInjected("s1");
		const context = buildAdditionalContext(dir, { cwd: dir, session_id: "s1" });
		expect(context).not.toContain("<EXTREMELY_IMPORTANT>");
		expect(context).not.toContain("<guidelines>");
		expect(context).toContain("[superharness workflow-state] Phase: plan");
	});

	it("falls back to first-injection behavior when session_id is missing", () => {
		const dir = setupProject();
		const context = buildAdditionalContext(dir, { cwd: dir });
		expect(context).toContain("<EXTREMELY_IMPORTANT>");
		expect(context).toContain("[superharness workflow-state] Phase: plan");
	});
});

describe("buildOutput", () => {
	it("uses the UserPromptSubmit hook event name", () => {
		expect(buildOutput("ctx")).toEqual({
			hookSpecificOutput: {
				hookEventName: "UserPromptSubmit",
				additionalContext: "ctx",
			},
		});
	});
});

describe("runHook", () => {
	it("records the full user prompt in the project learning trace", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);

		const writes: string[] = [];
		runHook(
			{ cwd: dir, session_id: "s1", prompt: "keep the public API stable" },
			{ write: (content) => writes.push(content) },
		);

		const trace = readFileSync(
			join(dir, ".superharness", "trace.jsonl"),
			"utf-8",
		);
		const entry = JSON.parse(trace.trim());
		expect(entry.event).toBe("user:prompt");
		expect(entry.detail).toBe("keep the public API stable");
		expect(entry.ref).toMatch(/^prompt-/);
		expect(writes[0]).toContain(entry.ref);
	});

	it("injects the learn gate after recording a qualifying signal", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		writeFileSync(
			join(dir, ".superharness", "trace.jsonl"),
			JSON.stringify({
				event: "learn:signal",
				confidence: 0.9,
				detail: "s",
			}),
		);
		const writes: string[] = [];

		runHook(
			{ cwd: dir, session_id: "s1", prompt: "continue" },
			{ write: (content) => writes.push(content) },
		);

		expect(writes).toHaveLength(1);
		expect(writes[0]).toContain("[LEARN GATE]");
	});

	it("rolls back a newly claimed marker when writing stdout fails", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		const writer = vi.fn(() => {
			throw new Error("write failed");
		});

		expect(() =>
			runHook(
				{ cwd: dir, session_id: "s1" },
				{
					write: writer,
				},
			),
		).not.toThrow();
		expect(writer).toHaveBeenCalledTimes(1);
		expect(hasInjectedSession("s1")).toBe(false);
		expect(existsSync(getSessionMarkerPath("s1"))).toBe(false);
	});

	it("rolls back a newly claimed marker when context composition fails", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		const workflowPath = join(dir, ".superharness", "workflow.md");
		const writer = vi.fn();

		rmSync(workflowPath);
		mkdirSync(workflowPath, { recursive: true });

		expect(() =>
			runHook(
				{ cwd: dir, session_id: "s1" },
				{
					write: writer,
				},
			),
		).not.toThrow();
		expect(writer).not.toHaveBeenCalled();
		expect(hasInjectedSession("s1")).toBe(false);
		expect(existsSync(getSessionMarkerPath("s1"))).toBe(false);
	});

	it("keeps the marker after a successful write so later prompts can use breadcrumb only", () => {
		const dir = setupProject();
		const stateDir = makeTempDir();
		vi.stubEnv("SUPERHARNESS_STATE_DIR", stateDir);
		const writes: string[] = [];

		runHook(
			{ cwd: dir, session_id: "s1" },
			{
				write: (content) => {
					writes.push(content);
				},
			},
		);
		runHook(
			{ cwd: dir, session_id: "s1" },
			{
				write: (content) => {
					writes.push(content);
				},
			},
		);

		expect(writes).toHaveLength(2);
		expect(writes[0]).toContain("<EXTREMELY_IMPORTANT>");
		expect(writes[1]).not.toContain("<EXTREMELY_IMPORTANT>");
		expect(writes[1]).toContain("[superharness workflow-state] Phase: plan");
		expect(hasInjectedSession("s1")).toBe(true);
	});
});
