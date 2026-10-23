import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("reports failed prerequisites without counting later observations as a passed case", () => {
	const root = mkdtempSync(join(tmpdir(), "sh-cli-report-"));
	try {
		const input = join(root, "results.json");
		writeFileSync(
			join(root, "shot.png"),
			Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1sAAAAASUVORK5CYII=",
				"base64",
			),
		);
		writeFileSync(
			input,
			JSON.stringify({
				title: "页面测试 <script>alert(1)</script>",
				startedAt: "2026-10-16T01:00:00Z",
				finishedAt: "2026-10-16T01:01:00Z",
				cases: [
					{
						id: "history",
						feature: "历史选择",
						check: "选择城市不回填关键词",
						screenshots: ["shot.png"],
						steps: [
							{
								action: "打开历史",
								expected: "显示历史",
								actual: "超时",
								status: "failed",
							},
							{
								action: "查看关键词",
								expected: "空值",
								actual: "空值",
								status: "passed",
							},
						],
						requests: [
							{
								method: "POST",
								url: "https://example.test/history?token=secret-query",
								mode: "mock",
								request: {
									authorization: "secret-header",
									"x-api-key": "secret-api",
									city: "杭州",
								},
								response: {
									status: 200,
									body: { city: "杭州", token: "secret-body" },
								},
							},
							{
								method: "GET",
								url: "/raw",
								mode: "mock",
								request:
									"Authorization: Bearer secret-raw\nCookie: session=secret-cookie\nGET https://alice:secret-pass@example.test/private\n< Set-Cookie: session=secret-session",
								response: '{"access_token":"secret-json","count":3}',
							},
						],
					},
					{ id: "pending", feature: "列表", check: "切换城市", steps: [] },
				],
			}),
		);
		const result = spawnSync(
			process.execPath,
			["skills/quality/e2e-execute/scripts/cli-report.mjs", input],
			{ encoding: "utf8" },
		);
		assert.equal(result.status, 1, result.stderr);
		const summary = JSON.parse(result.stdout).summary;
		assert.deepEqual(summary, {
			total: 2,
			passed: 0,
			failed: 1,
			blocked: 0,
			notRun: 1,
		});
		const html = readFileSync(join(root, "test-report.html"), "utf8");
		assert.ok(html.includes("杭州"));
		assert.ok(html.includes('class="shot"'));
		assert.ok(html.includes("shot.png"));
		assert.ok(html.includes('href="#shot-0-0"'));
		assert.ok(html.includes('class="lightbox"'));
		assert.ok(html.includes("zoom-radio"));
		assert.ok(html.includes(">适应<"));
		assert.ok(html.includes(">2x<"));
		assert.ok(html.includes(">3x<"));
		assert.ok(html.includes(">原图<"));
		assert.ok(html.includes("user-scalable=yes"));
		assert.ok(html.includes("touch-action:pinch-zoom"));
		assert.ok(html.includes("请求/响应"));
		assert.ok(html.includes("&lt;script&gt;"));
		assert.ok(!html.includes("<script>alert"));
		assert.ok(
			!/secret-(?:query|header|body|api|raw|cookie|json|pass|session)/.test(
				html,
			),
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
