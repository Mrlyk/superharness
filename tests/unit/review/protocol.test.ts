import { describe, expect, it } from "vitest";
import {
	REVIEW_OUTPUT_SCHEMA,
	buildReviewPrompt,
	parseReviewOutput,
} from "../../../src/review/protocol.js";

describe("parseReviewOutput", () => {
	it("publishes the strict verdict schema used by capable providers", () => {
		expect(REVIEW_OUTPUT_SCHEMA).toMatchObject({
			type: "object",
			additionalProperties: false,
			required: ["verdict", "summary", "findings"],
			properties: {
				verdict: { enum: ["APPROVED", "REVISE"] },
				findings: {
					items: {
						additionalProperties: false,
						required: [
							"id",
							"severity",
							"summary",
							"evidence",
							"recommendation",
						],
					},
				},
			},
		});
	});

	it("gives signal-only reviewers grounded adversarial guidance and a parseable finding example", () => {
		const prompt = buildReviewPrompt({
			context: {
				target: "prd",
				targetPath: "/task/prd.md",
				materials: [
					{ role: "prd", path: "/task/prd.md" },
					{ role: "contract", path: "/task/contract.md" },
				],
				originalRequirementSummary: "支持结账",
			},
			format: "signal",
		});

		expect(prompt).toContain("主动尝试证伪");
		expect(prompt).toContain("只报告实质性问题");
		expect(prompt).toContain("不得编造");
		expect(prompt).toContain(
			"每个 finding 必须且只能包含 id、severity、summary、evidence、recommendation",
		);

		const exampleFindingsLine = prompt
			.split("\n")
			.find((line) => line.startsWith("REVIEW_FINDINGS: ["));
		expect(exampleFindingsLine).toBeDefined();
		const exampleOutput = [
			"REVIEW_VERDICT: REVISE",
			"REVIEW_SUMMARY: 失败路径缺少可验证的验收标准",
			exampleFindingsLine,
		].join("\n");

		expect(parseReviewOutput({ output: exampleOutput })).toMatchObject({
			parsed: true,
			verdict: "REVISE",
			findings: [
				{
					id: "F1",
					severity: "high",
				},
			],
		});
	});

	it("gives schema-capable plan reviewers a parseable JSON example and plan-specific attack surface", () => {
		const prompt = buildReviewPrompt({
			context: {
				target: "plan",
				targetPath: "/task/plan.md",
				materials: [
					{ role: "plan", path: "/task/plan.md" },
					{ role: "prd", path: "/task/prd.md" },
					{ role: "contract", path: "/task/contract.md" },
				],
			},
			format: "json",
		});

		expect(prompt).toContain("需求映射");
		expect(prompt).toContain("公共 seam");
		expect(prompt).toContain("回滚风险");
		const exampleLine = prompt
			.split("\n")
			.find((line) => line.startsWith('{"verdict":"REVISE"'));
		expect(exampleLine).toBeDefined();
		expect(parseReviewOutput({ output: exampleLine ?? "" })).toMatchObject({
			parsed: true,
			verdict: "REVISE",
			findings: [{ id: "F1", severity: "high" }],
		});
	});

	it("keeps output examples aligned with the reviewed document type", () => {
		const planSignalPrompt = buildReviewPrompt({
			context: {
				target: "plan",
				targetPath: "/task/plan.md",
				materials: [{ role: "plan", path: "/task/plan.md" }],
			},
			format: "signal",
		});
		const prdJsonPrompt = buildReviewPrompt({
			context: {
				target: "prd",
				targetPath: "/task/prd.md",
				materials: [{ role: "prd", path: "/task/prd.md" }],
			},
			format: "json",
		});

		expect(planSignalPrompt).toContain("plan.md 的执行步骤直接使用外部依赖");
		expect(planSignalPrompt).not.toContain("prd.md「验收标准」只描述成功结果");
		expect(prdJsonPrompt).toContain("prd.md「验收标准」只描述成功结果");
		expect(prdJsonPrompt).not.toContain("plan.md 的执行步骤直接使用外部依赖");
	});

	it("normalizes a strict JSON review verdict", () => {
		const output = JSON.stringify({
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
		});

		expect(parseReviewOutput({ output })).toEqual({
			parsed: true,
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
		});
	});

	it("normalizes the exact signal-line protocol", () => {
		const output = [
			"",
			"REVIEW_VERDICT: APPROVED",
			"REVIEW_SUMMARY: 范围与验收标准完整",
			"REVIEW_FINDINGS: []",
		].join("\n");

		expect(parseReviewOutput({ output })).toEqual({
			parsed: true,
			verdict: "APPROVED",
			summary: "范围与验收标准完整",
			findings: [],
		});
	});

	it("rejects a verdict mentioned only in free-form prose", () => {
		const output = "After reading the plan, I consider it APPROVED overall.";

		expect(parseReviewOutput({ output })).toEqual({
			parsed: false,
			reason: "unrecognized-output",
			rawOutput: output,
		});
	});
});
