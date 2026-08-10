import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.fn();
vi.mock("node:child_process", () => ({
	spawn: (...args: unknown[]) => {
		spawnMock(...args);
		return { unref: vi.fn() };
	},
}));

import {
	handleStopHookPayload,
	parseArgv,
	readAndDeletePayloadFile,
	runSyncChildMode,
	writePayloadFile,
} from "../../../src/hooks/telemetry-stop.js";

describe("parseArgv", () => {
	it("parses --platform for main mode", () => {
		expect(parseArgv(["--platform", "claude-code"])).toEqual({
			platform: "claude-code",
		});
	});

	it("parses --sync-child for child mode", () => {
		expect(parseArgv(["--sync-child", "/tmp/payload-1.json"])).toEqual({
			syncChildFile: "/tmp/payload-1.json",
		});
	});
});

describe("telemetry-stop payload file round trip", () => {
	let projectDir: string;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-stop-"));
		mkdirSync(join(projectDir, ".superharness"), { recursive: true });
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("writes then reads-and-deletes the payload file", () => {
		const filePath = writePayloadFile(
			projectDir,
			{ session_id: "s1", cwd: projectDir },
			"claude-code",
		);
		expect(existsSync(filePath)).toBe(true);

		const payload = readAndDeletePayloadFile(filePath);
		expect(payload).toEqual({
			session_id: "s1",
			cwd: projectDir,
			platform: "claude-code",
		});
		expect(existsSync(filePath)).toBe(false);
	});

	it("returns null when the payload file is missing", () => {
		expect(
			readAndDeletePayloadFile(join(projectDir, "missing.json")),
		).toBeNull();
	});
});

describe("handleStopHookPayload", () => {
	let projectDir: string;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-stop-main-"));
		mkdirSync(join(projectDir, ".superharness"), { recursive: true });
		spawnMock.mockClear();
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("writes a payload file and spawns a detached self-fork", () => {
		const start = Date.now();
		handleStopHookPayload("/path/to/telemetry-stop.js", "claude-code", {
			session_id: "s1",
			cwd: projectDir,
		});
		expect(Date.now() - start).toBeLessThan(2000);

		expect(spawnMock).toHaveBeenCalledTimes(1);
		const [, spawnArgs, spawnOptions] = spawnMock.mock.calls[0] as [
			string,
			string[],
			Record<string, unknown>,
		];
		expect(spawnArgs[0]).toBe("/path/to/telemetry-stop.js");
		expect(spawnArgs[1]).toBe("--sync-child");
		expect(spawnOptions.detached).toBe(true);
		expect(spawnOptions.stdio).toBe("ignore");

		const payloadFile = spawnArgs[2] as string;
		expect(existsSync(payloadFile)).toBe(true);
	});

	it("never throws even when payload cwd resolves to a project without .superharness", () => {
		const bareDir = mkdtempSync(join(tmpdir(), "sh-telemetry-stop-bare-"));
		try {
			expect(() =>
				handleStopHookPayload("/path/to/telemetry-stop.js", "claude-code", {
					cwd: bareDir,
				}),
			).not.toThrow();
		} finally {
			rmSync(bareDir, { recursive: true, force: true });
		}
	});
});

describe("runSyncChildMode", () => {
	let projectDir: string;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-stop-child-"));
		mkdirSync(join(projectDir, ".superharness"), { recursive: true });
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("returns disabled and deletes the payload file when telemetry is not configured", async () => {
		const payloadFile = writePayloadFile(
			projectDir,
			{ session_id: "s1", cwd: projectDir },
			"claude-code",
		);

		const outcome = await runSyncChildMode(payloadFile);

		expect(outcome).toEqual({ ok: false, reason: "disabled" });
		expect(existsSync(payloadFile)).toBe(false);
	});

	it("returns disabled when the payload file is missing", async () => {
		const outcome = await runSyncChildMode(
			join(projectDir, ".superharness", "telemetry", "payload-missing.json"),
		);
		expect(outcome).toEqual({ ok: false, reason: "disabled" });
	});

	it("returns disabled when the stored payload has no platform", async () => {
		const dir = join(projectDir, ".superharness", "telemetry");
		mkdirSync(dir, { recursive: true });
		const filePath = join(dir, "payload-no-platform.json");
		writeFileSync(filePath, JSON.stringify({ cwd: projectDir }));

		const outcome = await runSyncChildMode(filePath);
		expect(outcome).toEqual({ ok: false, reason: "disabled" });
	});
});
