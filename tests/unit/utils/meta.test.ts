import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	readPlatforms,
	writeMeta,
	writePlatforms,
} from "../../../src/utils/meta.js";

describe("meta utils", () => {
	let dir: string;
	let configPath: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "sh-meta-"));
		configPath = join(dir, "config.yaml");
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	it("appends _meta block when missing", () => {
		writeFileSync(configPath, "project:\n  name: demo\n");
		writeMeta(configPath, {
			superharnessVersion: "1.1.0",
			lastUpdatedAt: "2026-04-13T00:00:00.000Z",
		});
		const out = readFileSync(configPath, "utf-8");
		expect(out).toContain('superharnessVersion: "1.1.0"');
		expect(out).toContain('lastUpdatedAt: "2026-04-13T00:00:00.000Z"');
		expect(out.indexOf("project:")).toBeLessThan(out.indexOf("_meta:"));
	});

	it("replaces existing _meta block in place", () => {
		writeFileSync(
			configPath,
			[
				"project:",
				"  name: demo",
				"",
				"_meta:",
				'  superharnessVersion: "0.1.0"',
				'  lastUpdatedAt: "2026-01-01T00:00:00.000Z"',
				"",
			].join("\n"),
		);
		writeMeta(configPath, {
			superharnessVersion: "0.3.0",
			lastUpdatedAt: "2026-04-13T00:00:00.000Z",
		});
		const out = readFileSync(configPath, "utf-8");
		expect(out).toContain('superharnessVersion: "0.3.0"');
		expect(out).not.toContain('superharnessVersion: "0.1.0"');
		// 只应有一个 _meta 头
		expect(out.match(/_meta:/g)?.length).toBe(1);
	});

	it("does nothing when config does not exist", () => {
		writeMeta(configPath, {
			superharnessVersion: "0.3.0",
			lastUpdatedAt: "x",
		});
		expect(() => readFileSync(configPath, "utf-8")).toThrow();
	});

	it("reads platforms list from yaml", () => {
		writeFileSync(
			configPath,
			[
				"project:",
				"  name: demo",
				"",
				"platforms:",
				"  - claude-code",
				"  - cursor",
				"",
				"observability:",
				"  trace: true",
				"",
			].join("\n"),
		);
		expect(readPlatforms(configPath)).toEqual(["claude-code", "cursor"]);
	});

	it("returns null when platforms field absent", () => {
		writeFileSync(configPath, "project:\n  name: demo\n");
		expect(readPlatforms(configPath)).toBeNull();
	});

	it("returns null for non-existent file", () => {
		expect(readPlatforms(join(dir, "missing.yaml"))).toBeNull();
	});

	it("replaces existing platforms block in place", () => {
		writeFileSync(
			configPath,
			[
				"project:",
				"  name: demo",
				"",
				"platforms:",
				"  - claude-code",
				"",
				"observability:",
				"  trace: true",
				"",
			].join("\n"),
		);
		expect(writePlatforms(configPath, ["claude-code", "codex"])).toBe(true);
		const out = readFileSync(configPath, "utf-8");
		expect(readPlatforms(configPath)).toEqual(["claude-code", "codex"]);
		// 其余内容原样保留
		expect(out).toContain("project:");
		expect(out).toContain("observability:");
		expect(out).toContain("  trace: true");
		// 只应有一个 platforms 头
		expect(out.match(/platforms:/g)?.length).toBe(1);
	});

	it("appends platforms block when missing", () => {
		writeFileSync(configPath, "project:\n  name: demo\n");
		expect(writePlatforms(configPath, ["cursor"])).toBe(true);
		expect(readPlatforms(configPath)).toEqual(["cursor"]);
		const out = readFileSync(configPath, "utf-8");
		expect(out.indexOf("project:")).toBeLessThan(out.indexOf("platforms:"));
	});

	it("writePlatforms does nothing when config does not exist", () => {
		expect(writePlatforms(join(dir, "missing.yaml"), ["codex"])).toBe(false);
		expect(() => readFileSync(join(dir, "missing.yaml"), "utf-8")).toThrow();
	});
});
