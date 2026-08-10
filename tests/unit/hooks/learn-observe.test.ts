import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	buildLearnNudge,
	cleanupArchive,
	countUnconsumedSignals,
	extractLastAssistantSummary,
	readLearnState,
	recordUserPromptObservation,
	writeLearnState,
} from "../../../src/hooks/learn-observe.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-learn-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
	process.env.SUPERHARNESS_NO_LEARN = undefined;
	process.env.SUPERHARNESS_LEARN_ROTATE_BYTES = undefined;
	process.env.SUPERHARNESS_LEARN_MIN_HIGH = undefined;
	process.env.SUPERHARNESS_LEARN_MIN_MED = undefined;
	process.env.SUPERHARNESS_LEARN_COOLDOWN_MS = undefined;
	process.env.SUPERHARNESS_LEARN_NUDGE_MS = undefined;
});

function setupProject(): string {
	const dir = makeTempDir();
	mkdirSync(join(dir, ".superharness"), { recursive: true });
	return dir;
}

function setupActiveTask(dir: string): void {
	const taskDir = join(dir, ".superharness", "tasks", "07-16-learn");
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify({
			name: "learn",
			status: "in_progress",
			phase: "implement",
			profile: "lite",
			sprint: { current: 2, total: 5 },
			worktree_path: dir,
		}),
	);
}

function tracePath(dir: string): string {
	return join(dir, ".superharness", "trace.jsonl");
}

function writeSignals(dir: string, confidences: number[]): void {
	writeFileSync(
		tracePath(dir),
		confidences
			.map((confidence) =>
				JSON.stringify({
					event: "learn:signal",
					confidence,
					detail: "s",
				}),
			)
			.join("\n"),
	);
}

describe("recordUserPromptObservation", () => {
	it("appends a user:prompt entry with full text", () => {
		const dir = setupProject();
		recordUserPromptObservation({
			projectDir: dir,
			prompt: "fix the login bug",
		});
		const lines = readFileSync(tracePath(dir), "utf-8").trim().split("\n");
		const entry = JSON.parse(lines[0]);
		expect(entry.event).toBe("user:prompt");
		expect(entry.detail).toBe("fix the login bug");
		expect(entry.ts).toBeTruthy();
	});

	it("writes the shared trace schema and returns a stable prompt ref", () => {
		const dir = setupProject();
		setupActiveTask(dir);
		const ref = recordUserPromptObservation({
			projectDir: dir,
			prompt: "keep the API stable",
		});
		const entry = JSON.parse(readFileSync(tracePath(dir), "utf-8").trim());

		expect(ref).toMatch(/^prompt-/);
		expect(entry).toMatchObject({
			phase: "implement",
			event: "user:prompt",
			detail: "keep the API stable",
			task: 2,
			ref,
			profile: "lite",
		});
	});

	it("attributes observations to the sprint-current task without batch scope", () => {
		const dir = setupProject();
		const taskDir = join(dir, ".superharness", "tasks", "08-03-dag");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({
				status: "in_progress",
				phase: "implement",
				worktree_path: dir,
				sprint: { current: 2, total: 3 },
				tasks: [{ id: 2, status: "in_progress" }],
			}),
		);

		recordUserPromptObservation({ projectDir: dir, prompt: "continue" });
		const entry = JSON.parse(readFileSync(tracePath(dir), "utf-8").trim());
		expect(entry).toMatchObject({ task: 2 });
		expect(entry).not.toHaveProperty("batch");
	});

	it("records task notifications separately and does not issue a prompt ref", () => {
		const dir = setupProject();
		setupActiveTask(dir);
		const ref = recordUserPromptObservation({
			projectDir: dir,
			prompt:
				"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>Claude API 529</summary></task-notification>",
		});
		const entry = JSON.parse(readFileSync(tracePath(dir), "utf-8").trim());

		expect(ref).toBeNull();
		expect(entry).toMatchObject({
			event: "agent:notification",
			taskId: "agent-7",
			status: "failed",
			reason: "provider-529",
			detail: "agent-7 failed: Claude API 529",
		});
		expect(entry).not.toHaveProperty("ref");
	});

	it("includes assistant_context extracted from transcript tail", () => {
		const dir = setupProject();
		const transcript = join(dir, "t.jsonl");
		writeFileSync(
			transcript,
			`${JSON.stringify({ type: "user", message: { content: "hi" } })}\n${JSON.stringify(
				{
					type: "assistant",
					message: {
						content: [{ type: "text", text: "I renamed getUser to fetchUser" }],
					},
				},
			)}\n`,
		);
		recordUserPromptObservation({
			projectDir: dir,
			prompt: "no, keep the old name",
			transcriptPath: transcript,
		});
		const entry = JSON.parse(readFileSync(tracePath(dir), "utf-8").trim());
		expect(entry.assistant_context).toContain("renamed getUser");
	});

	it("does nothing when disabled or prompt empty or no .superharness", () => {
		const dir = setupProject();
		process.env.SUPERHARNESS_NO_LEARN = "1";
		recordUserPromptObservation({ projectDir: dir, prompt: "x" });
		process.env.SUPERHARNESS_NO_LEARN = undefined;
		recordUserPromptObservation({ projectDir: dir, prompt: "   " });
		expect(existsSync(tracePath(dir))).toBe(false);
		const bare = makeTempDir();
		recordUserPromptObservation({ projectDir: bare, prompt: "x" });
		expect(existsSync(tracePath(bare))).toBe(false);
	});

	it.each([".cursor"])(
		"does nothing on excluded platform %s",
		(platformDir) => {
			const dir = setupProject();
			const original = process.argv[1];
			process.argv[1] = `/repo/${platformDir}/hooks/user-prompt-submit.js`;
			try {
				recordUserPromptObservation({ projectDir: dir, prompt: "x" });
				expect(existsSync(tracePath(dir))).toBe(false);
			} finally {
				process.argv[1] = original;
			}
		},
	);

	it("rotates the active file into trace.archive when oversized", () => {
		const dir = setupProject();
		process.env.SUPERHARNESS_LEARN_ROTATE_BYTES = "10";
		writeFileSync(
			tracePath(dir),
			'{"event":"user:prompt","detail":"0123456789"}\n',
		);
		recordUserPromptObservation({ projectDir: dir, prompt: "next" });
		const archived = readdirSync(join(dir, ".superharness", "trace.archive"));
		expect(archived).toHaveLength(1);
		expect(archived[0]).toMatch(/^rotated-.*\.jsonl$/);
		expect(readFileSync(tracePath(dir), "utf-8")).toContain("next");
	});

	it("starts a new JSONL line when the existing trace has no trailing newline", () => {
		const dir = setupProject();
		writeFileSync(
			tracePath(dir),
			JSON.stringify({ event: "learn:signal", confidence: 0.9 }),
		);
		recordUserPromptObservation({ projectDir: dir, prompt: "continue" });
		const lines = readFileSync(tracePath(dir), "utf-8").trim().split("\n");
		expect(lines).toHaveLength(2);
		expect(lines.map((line) => JSON.parse(line).event)).toEqual([
			"learn:signal",
			"user:prompt",
		]);
	});
});

describe("countUnconsumedSignals", () => {
	it("counts signals by confidence band and ignores other events", () => {
		const dir = setupProject();
		writeFileSync(
			tracePath(dir),
			[
				JSON.stringify({ event: "learn:signal", confidence: 0.9, detail: "a" }),
				JSON.stringify({ event: "learn:signal", confidence: 0.7, detail: "b" }),
				JSON.stringify({ event: "learn:signal", confidence: 0.5, detail: "c" }),
				JSON.stringify({ event: "learn:signal", confidence: 0.3, detail: "d" }),
				JSON.stringify({ event: "user:prompt", detail: "not a signal" }),
				"not json at all",
			].join("\n"),
		);
		expect(countUnconsumedSignals(dir)).toEqual({ high: 2, med: 3 });
	});

	it("counts valid JSONL independent of whitespace and string escaping", () => {
		const dir = setupProject();
		writeFileSync(
			tracePath(dir),
			[
				'{"event": "learn:signal", "confidence": 0.9}',
				'{"event":"learn\\u003asignal","confidence":0.9}',
			].join("\n"),
		);

		expect(countUnconsumedSignals(dir)).toEqual({ high: 2, med: 2 });
	});

	it("ignores ordinary task test failures and review findings", () => {
		const dir = setupProject();
		writeFileSync(
			tracePath(dir),
			[
				JSON.stringify({
					event: "implement:status",
					detail: "focused test failed",
					confidence: 0.9,
				}),
				JSON.stringify({
					event: "task-reviewer:verdict",
					detail: "Critical finding",
					confidence: 0.9,
				}),
			].join("\n"),
		);

		expect(countUnconsumedSignals(dir)).toEqual({ high: 0, med: 0 });
	});

	it("does not consume learn signals from a task workflow trace", () => {
		const dir = setupProject();
		const taskDir = join(dir, ".superharness", "tasks", "07-20-task");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "trace.jsonl"),
			JSON.stringify({ event: "learn:signal", confidence: 0.9 }),
		);

		expect(countUnconsumedSignals(dir)).toEqual({ high: 0, med: 0 });
	});

	it("returns zeros when the active file is missing", () => {
		expect(countUnconsumedSignals(setupProject())).toEqual({ high: 0, med: 0 });
	});

	it("recovers signals stranded in processing snapshots", () => {
		const dir = setupProject();
		const archiveDir = join(dir, ".superharness", "trace.archive");
		mkdirSync(archiveDir, { recursive: true });
		writeFileSync(
			join(archiveDir, "processing-crashed.jsonl"),
			JSON.stringify({ event: "learn:signal", confidence: 0.9 }),
		);

		expect(countUnconsumedSignals(dir)).toEqual({ high: 1, med: 1 });
		expect(buildLearnNudge(dir)).toContain("[LEARN GATE]");
	});
});

describe("learn state and archive cleanup", () => {
	it("round-trips learn-state.json", () => {
		const dir = setupProject();
		writeLearnState(dir, { lastSummaryTs: "2026-07-16T00:00:00Z" });
		expect(readLearnState(dir).lastSummaryTs).toBe("2026-07-16T00:00:00Z");
	});

	it("deletes archives older than the retention window, keeps fresh ones", () => {
		const dir = setupProject();
		const archiveDir = join(dir, ".superharness", "trace.archive");
		mkdirSync(archiveDir, { recursive: true });
		const oldFile = join(archiveDir, "rotated-old.jsonl");
		const newFile = join(archiveDir, "rotated-new.jsonl");
		writeFileSync(oldFile, "x");
		writeFileSync(newFile, "y");
		const old = new Date(Date.now() - 15 * 86400000);
		utimesSync(oldFile, old, old);
		cleanupArchive(dir);
		expect(existsSync(oldFile)).toBe(false);
		expect(existsSync(newFile)).toBe(true);
		expect(readLearnState(dir).lastCleanupTs).toBeTruthy();
	});
});

describe("extractLastAssistantSummary", () => {
	it("returns null for unreadable or foreign-format transcripts", () => {
		expect(extractLastAssistantSummary("/nonexistent/path")).toBeNull();
		const dir = makeTempDir();
		const foreign = join(dir, "f.json");
		writeFileSync(foreign, '{"someOtherFormat":true}');
		expect(extractLastAssistantSummary(foreign)).toBeNull();
	});
});

describe("buildLearnNudge", () => {
	it("returns empty when below both thresholds", () => {
		const dir = setupProject();
		writeSignals(dir, [0.5, 0.5]);
		expect(buildLearnNudge(dir)).toBe("");
	});

	it("fires on one high-confidence signal and records nudgedAt", () => {
		const dir = setupProject();
		writeSignals(dir, [0.7]);
		const nudge = buildLearnNudge(dir);
		expect(nudge).toContain("[LEARN GATE]");
		expect(nudge).toContain("learn-summarizer");
		expect(readLearnState(dir).nudgedAt).toBeTruthy();
	});

	it("fires on three medium-confidence signals", () => {
		const dir = setupProject();
		writeSignals(dir, [0.5, 0.5, 0.5]);
		expect(buildLearnNudge(dir)).toContain("[LEARN GATE]");
	});

	it("respects summary cooldown and nudge re-injection gap", () => {
		const dir = setupProject();
		writeSignals(dir, [0.9]);
		writeLearnState(dir, { lastSummaryTs: new Date().toISOString() });
		expect(buildLearnNudge(dir)).toBe("");
		writeLearnState(dir, { nudgedAt: new Date().toISOString() });
		expect(buildLearnNudge(dir)).toBe("");
		writeLearnState(dir, {
			nudgedAt: new Date(Date.now() - 16 * 60000).toISOString(),
		});
		expect(buildLearnNudge(dir)).toContain("[LEARN GATE]");
	});

	it("does not fire while a summarizer lock is active", () => {
		const dir = setupProject();
		writeSignals(dir, [0.9]);
		mkdirSync(join(dir, ".superharness", "learn-summarizer.lock"));
		expect(buildLearnNudge(dir)).toBe("");
	});

	it("supports threshold environment overrides", () => {
		const dir = setupProject();
		writeSignals(dir, [0.5, 0.5]);
		process.env.SUPERHARNESS_LEARN_MIN_MED = "2";
		expect(buildLearnNudge(dir)).toContain("[LEARN GATE]");
	});

	it("counts high-confidence signals toward an overridden medium threshold", () => {
		const dir = setupProject();
		writeSignals(dir, [0.7, 0.7, 0.7]);
		process.env.SUPERHARNESS_LEARN_MIN_HIGH = "4";
		process.env.SUPERHARNESS_LEARN_MIN_MED = "3";

		expect(buildLearnNudge(dir)).toContain("[LEARN GATE]");
	});

	it("returns empty when disabled", () => {
		const dir = setupProject();
		writeSignals(dir, [0.9]);
		process.env.SUPERHARNESS_NO_LEARN = "1";
		expect(buildLearnNudge(dir)).toBe("");
	});
});
