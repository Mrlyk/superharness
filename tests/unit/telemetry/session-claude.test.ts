import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseClaudeSession } from "../../../src/telemetry/session-claude.js";

const FIXTURES_DIR = join(__dirname, "fixtures");

describe("parseClaudeSession", () => {
	let sessionDir: string;

	beforeEach(() => {
		sessionDir = mkdtempSync(join(tmpdir(), "sh-telemetry-cc-"));
	});

	afterEach(() => {
		rmSync(sessionDir, { recursive: true, force: true });
	});

	it("sums usage across mainline and subagents with literal expectations", () => {
		const transcript = readFileSync(
			join(FIXTURES_DIR, "claude-transcript.jsonl"),
			"utf-8",
		);
		const subagent = readFileSync(
			join(FIXTURES_DIR, "claude-subagent.jsonl"),
			"utf-8",
		);
		const transcriptPath = join(sessionDir, "session.jsonl");
		writeFileSync(transcriptPath, transcript);
		const subagentsDir = join(sessionDir, "subagents");
		mkdirSync(subagentsDir, { recursive: true });
		writeFileSync(join(subagentsDir, "agent-a1.jsonl"), subagent);

		const result = parseClaudeSession(transcriptPath);

		expect(result).not.toBeNull();
		// mainline: (100+50)+(200+10) = 360; subagent: (40+5) = 45 -> 405
		expect(result?.tokens_input).toBe(405);
		// mainline: 30+80 = 110; subagent: 15 -> 125
		expect(result?.tokens_output).toBe(125);
		// mainline: 20+5 = 25; subagent: 2 -> 27
		expect(result?.tokens_cached).toBe(27);
		// 405 + 125 + 27
		expect(result?.tokens_total).toBe(557);
		// 2 条真人 user（tool_result 与 isMeta 不计）
		expect(result?.prompts).toBe(2);
		// 仅主线 1 个 tool_use block
		expect(result?.tool_calls).toBe(1);
		// 末条 assistant 的 model
		expect(result?.model).toBe("claude-fable-5");
		expect(result?.session_id).toBe("sess-cc-001");
	});

	it("returns null when the transcript file does not exist", () => {
		const result = parseClaudeSession(join(sessionDir, "missing.jsonl"));
		expect(result).toBeNull();
	});
});
