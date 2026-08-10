import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseQoderSession } from "../../../src/telemetry/session-qoder.js";

const FIXTURES_DIR = join(__dirname, "fixtures");

describe("parseQoderSession", () => {
	let workDir: string;

	beforeEach(() => {
		workDir = mkdtempSync(join(tmpdir(), "sh-telemetry-qoder-"));
	});

	afterEach(() => {
		rmSync(workDir, { recursive: true, force: true });
	});

	it("reports chars in/out with undefined tokens for a transcript without usage", () => {
		const transcript = readFileSync(
			join(FIXTURES_DIR, "qoder-transcript.jsonl"),
			"utf-8",
		);
		const transcriptPath = join(workDir, "session.jsonl");
		writeFileSync(transcriptPath, transcript);

		const result = parseQoderSession(transcriptPath);

		expect(result).not.toBeNull();
		expect(result?.tokens_input).toBeUndefined();
		expect(result?.tokens_output).toBeUndefined();
		expect(result?.tokens_cached).toBeUndefined();
		// "帮我写一个函数"(7) + "再加个注释"(5) = 12
		expect(result?.chars_in).toBe(12);
		// "思考中"(3) + "这是函数实现"(6) + "已添加注释"(5) = 14
		expect(result?.chars_out).toBe(14);
		expect(result?.prompts).toBe(2);
		expect(result?.tool_calls).toBe(1);
		expect(result?.session_id).toBe("sess-qoder-001");
	});

	it("returns null when the transcript file does not exist", () => {
		const result = parseQoderSession(join(workDir, "missing.jsonl"));
		expect(result).toBeNull();
	});
});
