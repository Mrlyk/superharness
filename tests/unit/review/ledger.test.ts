import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCurrentReviewState } from "../../../src/review/ledger.js";
import {
	haltDocumentReview,
	resolveDocumentReview,
	runDocumentReview,
} from "../../../src/review/runtime.js";
import type { ReviewProviderInvocationRequest } from "../../../src/review/types.js";

const tempDirs: string[] = [];

function makeProject(): { projectDir: string; taskDir: string } {
	const projectDir = mkdtempSync(join(tmpdir(), "review-ledger-"));
	tempDirs.push(projectDir);
	const taskDir = join(projectDir, ".superharness", "tasks", "07-20-demo");
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(join(taskDir, "prd.md"), "# Checkout\n");
	writeFileSync(join(taskDir, "contract.md"), "# Acceptance\n");
	writeFileSync(join(taskDir, "task.json"), '{"title":"Checkout"}\n');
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

describe("review ledger", () => {
	it("persists an approved PRD round and exposes it for the current input hash", async () => {
		const { projectDir, taskDir } = makeProject();
		let invocation: ReviewProviderInvocationRequest | undefined;
		const result = await runDocumentReview(
			{
				projectRoot: projectDir,
				taskDir,
				target: "prd",
				provider: "codex",
			},
			{
				invokeProvider: async (request) => {
					invocation = request;
					return {
						stdout: JSON.stringify({
							verdict: "APPROVED",
							summary: "需求范围与验收标准完整",
							findings: [],
						}),
						stderr: "provider diagnostic",
						exitCode: 0,
						signal: null,
						timedOut: false,
						durationMs: 37,
					};
				},
				now: () => new Date("2026-07-20T01:00:00Z"),
			},
		);

		expect(result).toMatchObject({
			target: "prd",
			provider: "codex",
			round: 1,
			status: "approved",
			verdict: {
				parsed: true,
				verdict: "APPROVED",
				summary: "需求范围与验收标准完整",
				findings: [],
			},
		});
		const prompt = invocation?.input ?? "";
		const realTaskDir = realpathSync(taskDir);
		expect(prompt).toContain(join(realTaskDir, "prd.md"));
		expect(prompt).toContain(join(realTaskDir, "contract.md"));
		expect(prompt).toContain("支持结账");
		expect(prompt).not.toContain("task.json");
		expect(existsSync(join(taskDir, "review-ledger.json"))).toBe(true);
		expect(readFileSync(join(taskDir, "review-ledger.md"), "utf8")).toContain(
			"需求范围与验收标准完整",
		);
		expect(readCurrentReviewState(taskDir, "prd")).toMatchObject({
			target: "prd",
			current: true,
			status: "approved",
			rounds: 1,
		});
		const traceEvents = readFileSync(join(taskDir, "trace.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(traceEvents.at(-1)).toMatchObject({
			event: "review:verdict",
			target: "prd",
			provider: "codex",
			round: 1,
			verdict: "APPROVED",
		});
	});

	it("renders findings and rebuttals as readable Markdown", async () => {
		const { projectDir, taskDir } = makeProject();
		const dependencies = {
			invokeProvider: async () => ({
				stdout: JSON.stringify({
					verdict: "REVISE",
					summary: "支付失败场景缺少验收标准",
					findings: [
						{
							id: "F1",
							severity: "high",
							summary: "缺少支付失败场景",
							evidence: "PRD 仅描述支付成功",
							recommendation: "补充失败状态与验收标准",
						},
					],
				}),
				stderr: "",
				exitCode: 0,
				signal: null,
				timedOut: false,
				durationMs: 10,
			}),
		};
		const request = {
			projectRoot: projectDir,
			taskDir,
			target: "prd" as const,
			provider: "codex" as const,
		};

		await runDocumentReview(request, dependencies);
		await runDocumentReview(
			{
				...request,
				rebuttal: {
					finding: "缺少支付失败场景",
					evidence: "contract.md 已覆盖支付拒绝",
					response: "失败路径已经具备验收标准",
				},
			},
			dependencies,
		);

		const markdown = readFileSync(join(taskDir, "review-ledger.md"), "utf8");
		expect(markdown).toContain("Findings:");
		expect(markdown).toContain("- [high] F1 — 缺少支付失败场景");
		expect(markdown).toContain("  Evidence: PRD 仅描述支付成功");
		expect(markdown).toContain("  Recommendation: 补充失败状态与验收标准");
		expect(markdown).toContain("Rebuttal:");
		expect(markdown).toContain("- Finding: 缺少支付失败场景");
		expect(markdown).toContain("- Evidence: contract.md 已覆盖支付拒绝");
		expect(markdown).toContain("- Response: 失败路径已经具备验收标准");
	});

	it("marks the previous verdict stale after the reviewed document changes", async () => {
		const { projectDir, taskDir } = makeProject();
		await runDocumentReview(
			{
				projectRoot: projectDir,
				taskDir,
				target: "prd",
				provider: "codex",
			},
			{
				invokeProvider: async () => ({
					stdout: JSON.stringify({
						verdict: "APPROVED",
						summary: "当前版本完整",
						findings: [],
					}),
					stderr: "",
					exitCode: 0,
					signal: null,
					timedOut: false,
					durationMs: 10,
				}),
			},
		);

		writeFileSync(join(taskDir, "prd.md"), "# Checkout\n\nChanged.\n");

		expect(readCurrentReviewState(taskDir, "prd")).toEqual({
			target: "prd",
			current: false,
			status: "stale",
			previousDocumentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
			currentDocumentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
			rounds: 1,
		});
		expect(readCurrentReviewState(taskDir, "prd")).not.toHaveProperty(
			"verdict",
		);
	});

	it("keeps PRD and Plan review states independent", async () => {
		const { projectDir, taskDir } = makeProject();
		writeFileSync(join(taskDir, "plan.md"), "# Delivery plan\n");
		const guidesDir = join(projectDir, ".superharness", "spec", "guides");
		mkdirSync(guidesDir, { recursive: true });
		writeFileSync(join(guidesDir, "index.md"), "# Project Guides\n");
		const dependencies = {
			invokeProvider: async () => ({
				stdout: JSON.stringify({
					verdict: "APPROVED",
					summary: "文档完整",
					findings: [],
				}),
				stderr: "",
				exitCode: 0,
				signal: null,
				timedOut: false,
				durationMs: 10,
			}),
		};

		await runDocumentReview(
			{ projectRoot: projectDir, taskDir, target: "prd", provider: "codex" },
			dependencies,
		);
		await runDocumentReview(
			{
				projectRoot: projectDir,
				taskDir,
				target: "plan",
				provider: "codex",
			},
			dependencies,
		);

		expect({
			prd: readCurrentReviewState(taskDir, "prd"),
			plan: readCurrentReviewState(taskDir, "plan"),
		}).toMatchObject({
			prd: { current: true, status: "approved", rounds: 1 },
			plan: { current: true, status: "approved", rounds: 1 },
		});
	});

	it("records rebuttals and explicitly halts a third-round disagreement", async () => {
		const { projectDir, taskDir } = makeProject();
		const prompts: string[] = [];
		const dependencies = {
			invokeProvider: async (request: ReviewProviderInvocationRequest) => {
				prompts.push(request.input);
				return {
					stdout: JSON.stringify({
						verdict: "REVISE",
						summary: "仍有分歧",
						findings: [
							{
								id: "F1",
								severity: "medium",
								summary: "缺少边界说明",
								evidence: "PRD 第 2 节",
								recommendation: "补充边界",
							},
						],
					}),
					stderr: "",
					exitCode: 0,
					signal: null,
					timedOut: false,
					durationMs: 10,
				};
			},
		};
		const baseRequest = {
			projectRoot: projectDir,
			taskDir,
			target: "prd" as const,
			provider: "codex" as const,
		};

		await runDocumentReview(baseRequest, dependencies);
		await runDocumentReview(
			{
				...baseRequest,
				rebuttal: {
					finding: "缺少边界说明",
					evidence: "PRD 第 2 节已经限定内部用户",
					response: "该场景已经排除外部用户",
				},
			},
			dependencies,
		);
		await runDocumentReview(baseRequest, dependencies);
		const halted = haltDocumentReview(
			{ taskDir, target: "prd" },
			{ now: () => new Date("2026-07-20T02:00:00Z") },
		);

		expect(prompts).toHaveLength(3);
		expect(prompts[1]).toContain("缺少边界说明");
		expect(prompts[1]).toContain("PRD 第 2 节已经限定内部用户");
		expect(prompts[1]).toContain("该场景已经排除外部用户");
		expect(halted).toMatchObject({
			target: "prd",
			provider: "codex",
			round: 3,
			status: "user-decision",
		});
		expect(readCurrentReviewState(taskDir, "prd")).toMatchObject({
			current: true,
			status: "user-decision",
			rounds: 3,
		});
		const trace = readFileSync(join(taskDir, "trace.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(trace.at(-1)).toMatchObject({
			event: "review:halted",
			target: "prd",
			provider: "codex",
			round: 3,
			reason: "max-rounds",
		});

		writeFileSync(
			join(taskDir, "prd.md"),
			"# Checkout\n\nThe reviewer boundary was accepted.\n",
		);
		const resolved = resolveDocumentReview(
			{ taskDir, target: "prd", choice: "reviewer" },
			{ now: () => new Date("2026-07-20T03:00:00Z") },
		);

		expect(resolved).toMatchObject({
			target: "prd",
			provider: "codex",
			round: 3,
			status: "resolved",
			resolution: {
				target: "prd",
				choice: "reviewer",
				resolvedBy: "user",
			},
		});
		expect(readCurrentReviewState(taskDir, "prd")).toMatchObject({
			current: true,
			status: "resolved",
			rounds: 3,
			provider: "codex",
			resolution: {
				target: "prd",
				choice: "reviewer",
				resolvedBy: "user",
			},
		});
		const resolvedTrace = readFileSync(join(taskDir, "trace.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(resolvedTrace.at(-1)).toMatchObject({
			event: "review:resolved",
			target: "prd",
			provider: "codex",
			round: 3,
			choice: "reviewer",
		});
		expect(() =>
			resolveDocumentReview({ taskDir, target: "prd", choice: "author" }),
		).toThrow("not awaiting user decision");
	});
});
