import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	parseE2eCases,
	parseE2eConfig,
	validateE2eCases,
	validateE2eConfig,
} from "../../../src/commands/e2e.js";

const TMP_DIR = join(__dirname, "__e2e_test_tmp__");

beforeEach(() => {
	mkdirSync(TMP_DIR, { recursive: true });
});

afterEach(() => {
	rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("e2e cases and config parsing", () => {
	it("parses legacy meta fields", () => {
		const parsed = parseE2eCases(`meta:
  startup_cmd: "npm run dev"
  base_url: "http://localhost:3000"
  needs_auth: true
cases:
  - case_id: homepage
    goal: open homepage
    steps:
      - open: /
    expect:
      - text_present: Home
`);

		expect(parsed.meta).toMatchObject({
			startup_cmd: "npm run dev",
			base_url: "http://localhost:3000",
			needs_auth: true,
		});
		expect(validateE2eCases(parsed)).toEqual([]);
	});

	it("applies config defaults", () => {
		const config = parseE2eConfig(`app:
  startup_cmd: "npm run dev"
  base_url: "http://localhost:5173"
`);

		expect(config.app.startup_timeout_s).toBe(30);
		expect(config.auth.needs_auth).toBe(false);
		expect(config.browser.viewport).toEqual({ width: 1920, height: 1080 });
		expect(validateE2eConfig(config)).toEqual([]);
	});

	it("reports missing required config fields", () => {
		const errors = validateE2eConfig(
			parseE2eConfig('app:\n  startup_cmd: ""\n  base_url: ""\n'),
		);

		expect(errors).toEqual(
			expect.arrayContaining([
				expect.stringContaining("startup_cmd"),
				expect.stringContaining("base_url"),
			]),
		);
	});
});

describe("validateE2eCases - mtop mock body format", () => {
	it("warns when mtop mock body lacks ret field", () => {
		const yaml = `
cases:
  - case_id: test-mtop
    goal: "test mtop mock"
    mock:
      - url: "**/mtop.demo.common.greycheck/**"
        method: GET
        response:
          status: 200
          body:
            isSuccess: true
            data:
              result: []
    steps:
      - open: "/#/tools"
    expect:
      - visible: { role: "tab", name: "查询" }
`;
		const parsed = parseE2eCases(yaml);
		const errors = validateE2eCases(parsed);
		const mtopErrors = errors.filter((e) =>
			e.message.includes("mtop API 但 body 缺少 ret 字段"),
		);
		expect(mtopErrors.length).toBe(1);
	});

	it("passes when mtop mock body has ret field", () => {
		const yaml = `
cases:
  - case_id: test-mtop-ok
    goal: "test mtop mock correct format"
    mock:
      - url: "**/mtop.demo.common.greycheck/**"
        method: GET
        response:
          status: 200
          body:
            ret:
              - "SUCCESS::调用成功"
            data:
              result: []
    steps:
      - open: "/#/tools"
    expect:
      - visible: { role: "tab", name: "查询" }
`;
		const parsed = parseE2eCases(yaml);
		const errors = validateE2eCases(parsed);
		const mtopErrors = errors.filter((e) =>
			e.message.includes("mtop API 但 body 缺少 ret 字段"),
		);
		expect(mtopErrors.length).toBe(0);
	});

	it("does not check non-mtop mock bodies", () => {
		const yaml = `
cases:
  - case_id: test-rest
    goal: "test rest mock"
    mock:
      - url: "/api/users"
        method: GET
        response:
          status: 200
          body:
            id: 1
            name: "test"
    steps:
      - open: "/#/tools"
    expect:
      - visible: { role: "tab", name: "查询" }
`;
		const parsed = parseE2eCases(yaml);
		const errors = validateE2eCases(parsed);
		const mtopErrors = errors.filter((e) =>
			e.message.includes("mtop API 但 body 缺少 ret 字段"),
		);
		expect(mtopErrors.length).toBe(0);
	});

	it("does not check pending mocks", () => {
		const yaml = `
cases:
  - case_id: test-pending
    goal: "test pending mock"
    mock:
      - url: "**/mtop.demo.common.greycheck/**"
        method: GET
        response: pending
    steps:
      - open: "/#/tools"
    expect:
      - visible: { role: "tab", name: "查询" }
`;
		const parsed = parseE2eCases(yaml);
		const errors = validateE2eCases(parsed);
		const mtopErrors = errors.filter((e) =>
			e.message.includes("mtop API 但 body 缺少 ret 字段"),
		);
		expect(mtopErrors.length).toBe(0);
	});
});
