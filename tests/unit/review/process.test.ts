import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { invokeReviewProvider } from "../../../src/review/process.js";

describe("invokeReviewProvider", () => {
	it("passes stdin and keeps stdout separate from stderr", async () => {
		const script = [
			'process.stdin.setEncoding("utf8")',
			'let input = ""',
			'process.stdin.on("data", (chunk) => { input += chunk })',
			'process.stdin.on("end", () => {',
			"  process.stdout.write(`RESULT:${input}`)",
			'  process.stderr.write("provider diagnostic")',
			"})",
		].join(";");

		const result = await invokeReviewProvider({
			command: process.execPath,
			args: ["-e", script],
			input: "review packet",
			// 全量测试并行 spawn 负载下 node -e 启动可能超 1s，宽限到 10s（成功路径不依赖该值精确）。
			timeoutMs: 10_000,
		});

		expect({
			stdout: result.stdout,
			stderr: result.stderr,
			exitCode: result.exitCode,
			signal: result.signal,
			timedOut: result.timedOut,
			spawnError: result.spawnError,
		}).toEqual({
			stdout: "RESULT:review packet",
			stderr: "provider diagnostic",
			exitCode: 0,
			signal: null,
			timedOut: false,
			spawnError: undefined,
		});
	});

	it("times out and reclaims the provider process group", async () => {
		const testDir = mkdtempSync(join(tmpdir(), "review-process-"));
		const marker = join(testDir, "descendant-survived");
		try {
			const descendantScript =
				'setTimeout(() => require("node:fs").writeFileSync(process.argv[1], "alive"), 250)';
			const providerScript = [
				`require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(descendantScript)}, ${JSON.stringify(marker)}], { stdio: "ignore" })`,
				"setTimeout(() => process.exit(0), 700)",
			].join(";");

			const result = await invokeReviewProvider({
				command: process.execPath,
				args: ["-e", providerScript],
				input: "",
				timeoutMs: 60,
			});
			await new Promise((resolve) => setTimeout(resolve, 400));

			expect({
				timedOut: result.timedOut,
				descendantAlive: existsSync(marker),
			}).toEqual({ timedOut: true, descendantAlive: false });
		} finally {
			rmSync(testDir, { recursive: true, force: true });
		}
	});
});
