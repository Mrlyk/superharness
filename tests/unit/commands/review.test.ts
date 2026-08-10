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
import { afterEach, describe, expect, it } from "vitest";
import { createReviewCommand } from "../../../src/commands/review.js";
import { readCurrentReviewState } from "../../../src/review/ledger.js";
import { runDocumentReview } from "../../../src/review/runtime.js";
import type {
	ReviewProcessResult,
	ReviewProviderDetectionDependencies,
} from "../../../src/review/types.js";

const tempDirs: string[] = [];

function completed(stdout: string): ReviewProcessResult {
	return {
		stdout,
		stderr: "",
		exitCode: 0,
		signal: null,
		timedOut: false,
		durationMs: 1,
	};
}

function availableProviders(): ReviewProviderDetectionDependencies {
	return {
		codex: {
			readHelp: async () => completed("--sandbox --ephemeral --output-schema"),
			readAuthStatus: async () => completed("Logged in using ChatGPT"),
		},
		qoder: {
			readHelp: async () =>
				completed("--print --no-session-persistence --tools --permission-mode"),
			readAuthStatus: async () => completed('{"logged_in":true}'),
		},
		claudeCode: {
			readHelp: async () =>
				completed("--print --no-session-persistence --tools --json-schema"),
			readAuthStatus: async () => completed('{"loggedIn":true}'),
		},
	};
}

function makeProject(): { projectDir: string; taskDir: string } {
	const projectDir = mkdtempSync(join(tmpdir(), "review-command-"));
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

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("review command", () => {
	it("prints the ordered available providers as JSON", async () => {
		const output: string[] = [];
		const command = createReviewCommand({
			detectionDependencies: availableProviders(),
			writeOutput: (value) => output.push(value),
		});

		await command.parseAsync([
			"node",
			"review",
			"providers",
			"--host",
			"qoder",
		]);

		expect(JSON.parse(output.join(""))).toEqual({
			providers: [
				{ id: "codex", displayName: "Codex", command: "codex" },
				{
					id: "claude-code",
					displayName: "Claude Code",
					command: "claude",
				},
			],
		});
	});

	it("runs a document review through a fake provider and persists its result", async () => {
		const { projectDir, taskDir } = makeProject();
		const output: string[] = [];
		const command = createReviewCommand({
			cwd: () => projectDir,
			invokeProvider: async () =>
				completed(
					[
						"REVIEW_VERDICT: APPROVED",
						"REVIEW_SUMMARY: 文档可执行",
						"REVIEW_FINDINGS: []",
					].join("\n"),
				),
			writeOutput: (value) => output.push(value),
		});

		await command.parseAsync([
			"node",
			"review",
			"run",
			"--task",
			"07-20-demo",
			"--target",
			"prd",
			"--provider",
			"qoder",
		]);

		expect(JSON.parse(output.join(""))).toMatchObject({
			target: "prd",
			provider: "qoder",
			round: 1,
			status: "approved",
			verdict: { verdict: "APPROVED", summary: "文档可执行" },
		});
		expect(existsSync(join(taskDir, "review-ledger.json"))).toBe(true);
	});

	it("halts round three and persists the user's final author decision", async () => {
		const { projectDir, taskDir } = makeProject();
		const output: string[] = [];
		const dependencies = {
			cwd: () => projectDir,
			invokeProvider: async () =>
				completed(
					[
						"REVIEW_VERDICT: REVISE",
						"REVIEW_SUMMARY: 仍有分歧",
						`REVIEW_FINDINGS: ${JSON.stringify([
							{
								id: "F1",
								severity: "medium",
								summary: "缺少边界",
								evidence: "PRD",
								recommendation: "补充",
							},
						])}`,
					].join("\n"),
				),
			writeOutput: (value: string) => output.push(value),
		};

		for (let round = 0; round < 3; round += 1) {
			await createReviewCommand(dependencies).parseAsync([
				"node",
				"review",
				"run",
				"--task",
				"07-20-demo",
				"--target",
				"prd",
				"--provider",
				"qoder",
			]);
		}
		await createReviewCommand(dependencies).parseAsync([
			"node",
			"review",
			"halt",
			"--task",
			"07-20-demo",
			"--target",
			"prd",
		]);
		await createReviewCommand(dependencies).parseAsync([
			"node",
			"review",
			"resolve",
			"--task",
			"07-20-demo",
			"--target",
			"prd",
			"--choice",
			"author",
		]);

		expect(JSON.parse(output.at(-2) ?? "{}")).toMatchObject({
			target: "prd",
			round: 3,
			status: "user-decision",
		});
		expect(JSON.parse(output.at(-1) ?? "{}")).toMatchObject({
			target: "prd",
			round: 3,
			status: "resolved",
			resolution: {
				choice: "author",
				resolvedBy: "user",
				target: "prd",
			},
		});
		expect(readCurrentReviewState(taskDir, "prd")).toMatchObject({
			current: true,
			status: "resolved",
			resolution: { choice: "author", resolvedBy: "user", target: "prd" },
		});
	});

	it("classifies provider, invocation, invalid-output, and unparsed failures", async () => {
		const cases: Array<{
			expected: string;
			result: ReviewProcessResult;
		}> = [
			{
				expected: "provider-missing",
				result: {
					...completed(""),
					exitCode: null,
					spawnError: "spawn codex ENOENT",
				},
			},
			{
				expected: "invocation-failed",
				result: { ...completed(""), exitCode: 7, stderr: "quota exhausted" },
			},
			{
				expected: "invalid-output",
				result: completed(
					JSON.stringify({
						verdict: "APPROVED",
						summary: "claims approval with findings",
						findings: [{ id: "F1" }],
					}),
				),
			},
			{
				expected: "unparsed",
				result: completed("The plan looks APPROVED to me."),
			},
		];

		for (const failureCase of cases) {
			const { projectDir, taskDir } = makeProject();
			const result = await runDocumentReview(
				{
					projectRoot: projectDir,
					taskDir,
					target: "prd",
					provider: "codex",
				},
				{ invokeProvider: async () => failureCase.result },
			);

			expect(result).toMatchObject({
				status: "failed",
				failure: { reason: failureCase.expected },
			});
			expect(result.verdict).toBeUndefined();
			const trace = readFileSync(join(taskDir, "trace.jsonl"), "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			expect(trace.at(-1)).toMatchObject({
				event: "review:failed",
				reason: failureCase.expected,
			});
		}
	});
});
