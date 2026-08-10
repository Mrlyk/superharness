import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runDocumentReview } from "../../../src/review/runtime.js";
import type {
	ReviewProcessResult,
	ReviewProviderId,
	ReviewProviderInvocationRequest,
} from "../../../src/review/types.js";

const tempDirs: string[] = [];

function makeTask(): { projectDir: string; taskDir: string } {
	const projectDir = mkdtempSync(join(tmpdir(), "review-runtime-"));
	tempDirs.push(projectDir);
	const taskDir = join(projectDir, ".superharness", "tasks", "07-20-demo");
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(join(taskDir, "prd.md"), "# Checkout\n");
	writeFileSync(join(taskDir, "contract.md"), "# Acceptance\n");
	writeFileSync(
		join(taskDir, "trace.jsonl"),
		`${JSON.stringify({
			ts: "2026-07-20T00:00:00Z",
			phase: "plan",
			event: "workflow:start",
			detail: "用户输入: 支持结账",
		})}\n`,
	);
	return { projectDir, taskDir };
}

function approved(provider: ReviewProviderId): ReviewProcessResult {
	return {
		stdout:
			provider === "qoder"
				? "REVIEW_VERDICT: APPROVED\nREVIEW_SUMMARY: 可执行\nREVIEW_FINDINGS: []"
				: JSON.stringify({
						verdict: "APPROVED",
						summary: "可执行",
						findings: [],
					}),
		stderr: "",
		exitCode: 0,
		signal: null,
		timedOut: false,
		durationMs: 1,
	};
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("runDocumentReview provider invocation", () => {
	it.each([
		{
			provider: "qoder" as const,
			command: "qodercli",
			args: [
				"--print",
				"--no-session-persistence",
				"--tools",
				"Read",
				"--permission-mode",
				"dont_ask",
			],
		},
		{
			provider: "claude-code" as const,
			command: "claude",
			args: [
				"--print",
				"--no-session-persistence",
				"--tools",
				"Read",
				"--permission-mode",
				"plan",
				"--json-schema",
			],
		},
	])(
		"gives $provider the minimum read-only file capability",
		async ({ provider, command, args }) => {
			const { projectDir, taskDir } = makeTask();
			let invocation: ReviewProviderInvocationRequest | undefined;

			await runDocumentReview(
				{ projectRoot: projectDir, taskDir, target: "prd", provider },
				{
					invokeProvider: async (request) => {
						invocation = request;
						return approved(provider);
					},
				},
			);

			expect(invocation?.command).toBe(command);
			if (provider === "claude-code") {
				expect(invocation?.args.slice(0, -1)).toEqual(args);
				expect(() => JSON.parse(invocation?.args.at(-1) ?? "")).not.toThrow();
			} else {
				expect(invocation?.args).toEqual(args);
			}
		},
	);
});
