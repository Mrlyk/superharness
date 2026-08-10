import { describe, expect, it } from "vitest";
import {
	autoWrapMtopBody,
	buildFullUrl,
	buildMockMap,
	extractApiName,
	findRefByRoleName,
	findRefByText,
} from "../../../src/commands/e2e-verify-runner.js";
import type { E2eCase } from "../../../src/commands/e2e.js";

describe("buildFullUrl", () => {
	it("builds hash-mode URL with /#/ prefix", () => {
		expect(buildFullUrl("https://example.com", "/tools", "hash")).toBe(
			"https://example.com/#/tools",
		);
	});

	it("builds history-mode URL with direct path", () => {
		expect(buildFullUrl("https://example.com", "/tools", "history")).toBe(
			"https://example.com/tools",
		);
	});

	it("strips trailing slash from base_url", () => {
		expect(buildFullUrl("https://example.com/", "/tools", "hash")).toBe(
			"https://example.com/#/tools",
		);
	});

	it("handles empty routing_mode as history", () => {
		expect(buildFullUrl("https://example.com", "/tools", "")).toBe(
			"https://example.com/tools",
		);
	});
});

describe("findRefByRoleName", () => {
	it("finds ref by role and name in snapshot output", () => {
		const snapshot = `- button "查询" [ref=e3]\n- textbox "greyKey" [ref=e5]`;
		expect(findRefByRoleName(snapshot, "button", "查询")).toBe("@e3");
		expect(findRefByRoleName(snapshot, "textbox", "greyKey")).toBe("@e5");
	});

	it("returns null when element not found", () => {
		const snapshot = `- button "Submit" [ref=e1]`;
		expect(findRefByRoleName(snapshot, "button", "查询")).toBeNull();
	});

	it("matches role case-insensitively", () => {
		const snapshot = `- Button "查询" [ref=e1]`;
		expect(findRefByRoleName(snapshot, "button", "查询")).toBe("@e1");
	});
});

describe("findRefByText", () => {
	it("finds ref by text content", () => {
		const snapshot = `- button "查询" [ref=e3]\n- link "详情" [ref=e7]`;
		expect(findRefByText(snapshot, "查询")).toBe("@e3");
		expect(findRefByText(snapshot, "详情")).toBe("@e7");
	});

	it("returns null when text not found", () => {
		const snapshot = `- button "Submit" [ref=e1]`;
		expect(findRefByText(snapshot, "查询")).toBeNull();
	});
});

describe("extractApiName", () => {
	it("extracts API name from glob pattern", () => {
		expect(extractApiName("**/mtop.demo.common.greycheck/**")).toBe(
			"mtop.demo.common.greycheck",
		);
	});

	it("extracts path from simple URL pattern", () => {
		expect(extractApiName("/api/users")).toBe("api/users");
	});

	it("returns original when pattern is already clean", () => {
		expect(extractApiName("mtop.demo.create")).toBe("mtop.demo.create");
	});
});

describe("buildMockMap", () => {
	it("builds mock map from case with mocks", () => {
		const case_: E2eCase = {
			case_id: "test-case",
			goal: "test",
			mock: [
				{
					url: "**/mtop.demo.common.greycheck/**",
					method: "GET",
					response: {
						status: 200,
						body: { isSuccess: true },
					},
				},
			],
			steps: [],
			expect: [],
		};
		const map = buildMockMap(case_);
		expect(Object.keys(map)).toHaveLength(1);
		// autoWrapMtopBody transforms body to {ret, data}
		expect(map["mtop.demo.common.greycheck"].method).toBe("GET");
		expect(map["mtop.demo.common.greycheck"].status).toBe(200);
		const body = map["mtop.demo.common.greycheck"].body as {
			ret: string[];
			data: unknown;
		};
		expect(body.ret).toEqual(["SUCCESS::调用成功"]);
	});

	it("skips pending mocks", () => {
		const case_: E2eCase = {
			case_id: "test-case",
			goal: "test",
			mock: [
				{
					url: "**/mtop.demo.test/**",
					method: "GET",
					response: "pending" as const,
				},
			],
			steps: [],
			expect: [],
		};
		const map = buildMockMap(case_);
		expect(Object.keys(map)).toHaveLength(0);
	});

	it("returns empty map for case without mocks", () => {
		const case_: E2eCase = {
			case_id: "test-case",
			goal: "test",
			mock: [],
			steps: [],
			expect: [],
		};
		expect(buildMockMap(case_)).toEqual({});
	});
});

describe("autoWrapMtopBody", () => {
	it("wraps mtop success body with ret field", () => {
		const body = autoWrapMtopBody("**/mtop.demo.test/**", 200, {
			isSuccess: true,
			data: { result: [{ greyKey: "k", isGrey: true }] },
		});
		const b = body as { ret: string[]; data: unknown };
		expect(b.ret).toEqual(["SUCCESS::调用成功"]);
		expect(b.data).toEqual({ result: [{ greyKey: "k", isGrey: true }] });
	});

	it("wraps mtop error body with FAIL ret", () => {
		const body = autoWrapMtopBody("**/mtop.demo.test/**", 500, {
			isSuccess: false,
			message: "系统异常",
		});
		const b = body as { ret: string[]; data: unknown };
		expect(b.ret).toEqual(["FAIL::系统异常"]);
		expect(b.data).toEqual({});
	});

	it("does not wrap non-mtop URLs", () => {
		const body = autoWrapMtopBody("/api/users", 200, { id: 1 });
		expect(body).toEqual({ id: 1 });
	});

	it("does not wrap if ret already exists", () => {
		const original = { ret: ["SUCCESS::调用成功"], data: { ok: true } };
		const body = autoWrapMtopBody("**/mtop.demo.test/**", 200, original);
		expect(body).toBe(original);
	});

	it("wraps body without data field", () => {
		const body = autoWrapMtopBody("**/mtop.demo.test/**", 200, {
			result: [{ greyKey: "k", isGrey: true }],
			isSuccess: true,
		});
		const b = body as { ret: string[]; data: unknown };
		expect(b.ret).toEqual(["SUCCESS::调用成功"]);
		expect(b.data).toEqual({ result: [{ greyKey: "k", isGrey: true }] });
	});
});

describe("buildFullUrl hash prefix conflict", () => {
	it("does not double-prefix when path already has /#/", () => {
		expect(
			buildFullUrl(
				"https://preview.example.com/rsync/abc-8092/",
				"/#/tools",
				"hash",
			),
		).toBe("https://preview.example.com/rsync/abc-8092/#/tools");
	});

	it("does not double-prefix when path starts with #/", () => {
		expect(buildFullUrl("https://example.com", "#/tools", "hash")).toBe(
			"https://example.com/#/tools",
		);
	});

	it("still adds /# for plain paths in hash mode", () => {
		expect(buildFullUrl("https://example.com", "/tools", "hash")).toBe(
			"https://example.com/#/tools",
		);
	});
});
