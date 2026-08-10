import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * 真实栈端到端：本地 ui-wiki（Postgres 后端）起服务后，
 * 模拟三平台 Stop → `node dist/index.js telemetry sync` → HTTP ingest 落库 →
 * HTTP query 断言 → 幂等二跑。仅在 TELEMETRY_E2E=1 时执行；默认 `npm test`
 * 该 describe 整体 skip，不依赖任何外部环境（对齐 contract.md 条款）。
 *
 * 前置：本机另开终端在 ui-wiki 仓库执行
 *   `uv run python -m alembic upgrade head`（若尚未迁移）
 *   `SH_TELEMETRY_KEY=dev-key uv run fastapi dev app/main.py`
 * 然后：
 *   TELEMETRY_E2E=1 npx vitest run tests/e2e/telemetry.e2e.test.ts
 */

const packageRoot = process.cwd();
const cliPath = join(packageRoot, "dist", "index.js");
const fixtureDir = fileURLToPath(
	new URL("./fixtures/telemetry", import.meta.url),
);
const ccTranscript = join(fixtureDir, "claude-transcript.jsonl");
const codexRollout = join(fixtureDir, "codex-rollout.jsonl");
const qoderTranscript = join(fixtureDir, "qoder-transcript.jsonl");

const BASE_URL =
	process.env.TELEMETRY_E2E_BASE_URL ??
	"http://localhost:8000/api/v1/telemetry";
const API_KEY = process.env.TELEMETRY_E2E_KEY ?? "dev-key";

// 需求快照落库窗口固定在历史区间（2026-07 fixture 时间戳所在月），与「今天」无关，
// 保证测试在任意日期重跑都能命中相同的 query 窗口，不受时间流逝影响。
const WINDOW_FROM = "2026-07-01";
const WINDOW_TO = "2026-07-31";

// ---------------------------------------------------------------------------
// 手算期望值表（独立算据：三平台采集器口径 + fixture 字面输入）
// ---------------------------------------------------------------------------
//
// CC (tests/e2e/fixtures/telemetry/claude-transcript.jsonl，与 unit fixture 同源副本)：
//   行2 usage: input=100+cache_creation=50 -> +150 input；cache_read=20 -> +20 cached；output=30
//   行4 usage: input=200+cache_creation=10 -> +210 input；cache_read=5  -> +5  cached；output=80
//   tokens_input = 150+210 = 360；tokens_cached = 20+5 = 25；tokens_output = 30+80 = 110
//   tokens_total = 360+110+25 = 495
//   prompts：行1（字符串 content）+ 行6（字符串 content）= 2（行3 纯 tool_result 不计，行5 isMeta 不计）
//   tool_calls：行2 一个 tool_use = 1
//
// Codex (codex-rollout.jsonl)：末条 token_count（第7行）累计值：
//   tokens_input=2000, tokens_cached=200, tokens_output=400, tokens_reasoning=120, tokens_total=2720
//   prompts：两条 user_message（第3、5行）= 2
//
// Qoder (qoder-transcript.jsonl)：无 usage，按字符量：
//   charsIn：「帮我写一个函数」7 字 + 「再加个注释」5 字 = 12
//   charsOut：thinking「思考中」3 字 + text「这是函数实现」6 字 + text「已添加注释」5 字 = 14
//   prompts=2（两条 user 字符串 content），tool_calls=1（一个 tool_use）
//
// 需求快照（唯一 phase=complete 任务目录）：
//   base commit -> item1（a.js 新增 1 行）-> item2（b.js 新增 1 行）
//   task_items=2（两个 completed 项，均 <=2）；insertions=2（<150）-> size_bucket = "small"（v1 阈值）
//   trace: qa:result verdict=pass -> first_pass=true；task:transition to=complete -> finished_at
//
// trace 事件总数：项目级 trace.jsonl 5 条 + 任务级 trace.jsonl 3 条 = 8 条
//   其中仅 1 条 event="error:hook"（project 级第 4 行），用于 health.errors_30d 断言；
//   event="user:prompt" 行不携带任何用户输入原文字段，验证脱敏红线（服务端白名单 schema 天然拒绝多余字段）。
// ---------------------------------------------------------------------------

let projectDir: string;
let projectName: string;

function git(args: string[], env?: Record<string, string>): void {
	execFileSync("git", ["-C", projectDir, ...args], {
		env: { ...process.env, ...env },
	});
}

function commitFile(
	relPath: string,
	content: string,
	message: string,
	isoDate: string,
): string {
	const fullPath = join(projectDir, relPath);
	mkdirSync(join(fullPath, ".."), { recursive: true });
	writeFileSync(fullPath, content);
	git(["add", "-A"]);
	git(["commit", "-m", message], {
		GIT_AUTHOR_DATE: isoDate,
		GIT_COMMITTER_DATE: isoDate,
	});
	return execFileSync("git", ["-C", projectDir, "rev-parse", "HEAD"], {
		encoding: "utf-8",
	}).trim();
}

function writeJsonl(path: string, lines: unknown[]): void {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
}

function runSync(
	platform: string,
	transcript: string,
): {
	ok: boolean;
	reason?: string;
	accepted?: { events: number; sessions: number; requirements: number };
} {
	const result = spawnSync(
		process.execPath,
		[
			cliPath,
			"telemetry",
			"sync",
			"--platform",
			platform,
			"--transcript",
			transcript,
		],
		{ cwd: projectDir, encoding: "utf-8" },
	);
	expect(result.status, result.stderr || result.stdout).toBe(0);
	return JSON.parse(result.stdout);
}

async function query(
	path: string,
	params: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const search = new URLSearchParams({
		from: WINDOW_FROM,
		to: WINDOW_TO,
		...params,
	});
	const res = await fetch(`${BASE_URL}${path}?${search.toString()}`, {
		headers: { "X-SH-Key": API_KEY },
	});
	const body = (await res.json()) as Record<string, unknown>;
	return { status: res.status, body };
}

describe.runIf(process.env.TELEMETRY_E2E === "1")(
	"telemetry real-stack e2e",
	() => {
		// beforeAll 内含 npm run build（分钟级）；用例本身跨 3 次 CLI spawn + HTTP 往返。
		vi.setConfig({ hookTimeout: 180_000, testTimeout: 60_000 });

		beforeAll(async () => {
			const build = spawnSync("npm", ["run", "build"], {
				cwd: packageRoot,
				encoding: "utf-8",
			});
			expect(build.status, build.stderr || build.stdout).toBe(0);

			try {
				const res = await fetch(
					`${BASE_URL}/summary?from=${WINDOW_FROM}&to=${WINDOW_TO}`,
					{ headers: { "X-SH-Key": API_KEY } },
				);
				if (!res.ok) {
					throw new Error(`ui-wiki summary 探活返回 ${res.status}`);
				}
			} catch (err) {
				throw new Error(
					`无法连通本地 ui-wiki telemetry 服务（${BASE_URL}）：${
						err instanceof Error ? err.message : String(err)
					}\n请先在 ~/Work/Projects-py/ui-wiki 执行：\n  uv run python -m alembic upgrade head\n  SH_TELEMETRY_KEY=dev-key uv run fastapi dev app/main.py\n再重跑 TELEMETRY_E2E=1 npx vitest run tests/e2e/telemetry.e2e.test.ts`,
				);
			}

			projectName = `e2e-tlm-${process.pid}-${Date.now()}`;
			projectDir = join(tmpdir(), projectName);
			mkdirSync(join(projectDir, ".superharness", "tasks", "e2e-req"), {
				recursive: true,
			});
			git(["init", "-q", "-b", "main"]);
			git(["config", "user.email", "e2e-telemetry@example.com"]);
			git(["config", "user.name", "E2E Telemetry"]);

			const baseSha = commitFile(
				"README.md",
				"base\n",
				"base",
				"2026-07-15T08:00:00Z",
			);
			const commit1 = commitFile(
				"src/a.js",
				"a\n",
				"item1",
				"2026-07-15T08:10:00Z",
			);
			const commit2 = commitFile(
				"src/b.js",
				"b\n",
				"item2",
				"2026-07-15T08:20:00Z",
			);

			writeFileSync(
				join(projectDir, ".superharness", "config.yaml"),
				[
					"project:",
					`  name: ${projectName}`,
					"  type: auto",
					"",
					"telemetry:",
					"  enabled: true",
					`  endpoint: ${BASE_URL}`,
					`  api_key: ${API_KEY}`,
					"",
				].join("\n"),
			);

			const taskDir = join(projectDir, ".superharness", "tasks", "e2e-req");
			writeFileSync(
				join(taskDir, "task.json"),
				JSON.stringify(
					{
						name: "e2e-req",
						title: "E2E Telemetry Requirement",
						profile: "full",
						status: "completed",
						phase: "complete",
						implementation: { base_sha: baseSha },
						tasks: [
							{ id: 1, name: "item 1", status: "completed", commit: commit1 },
							{ id: 2, name: "item 2", status: "completed", commit: commit2 },
						],
						created_at: "2026-07-15T08:00:00Z",
						completed_at: "2026-07-15T08:30:00Z",
					},
					null,
					"\t",
				),
			);
			writeJsonl(join(taskDir, "trace.jsonl"), [
				{ ts: "2026-07-15T08:00:00Z", phase: "plan", event: "workflow:start" },
				{
					ts: "2026-07-15T08:15:00Z",
					phase: "qa",
					event: "qa:result",
					verdict: "pass",
				},
				{
					ts: "2026-07-15T08:30:00Z",
					phase: "complete",
					event: "task:transition",
					from: "qa",
					to: "complete",
				},
			]);

			writeJsonl(join(projectDir, ".superharness", "trace.jsonl"), [
				{ ts: "2026-07-15T07:00:00Z", event: "cli:init" },
				{ ts: "2026-07-15T07:05:00Z", phase: "plan", event: "workflow:start" },
				{
					ts: "2026-07-15T07:10:00Z",
					phase: "implement",
					event: "task:transition",
					from: "plan",
					to: "implement",
				},
				{
					ts: "2026-07-15T07:15:00Z",
					event: "error:hook",
					detail: "stop hook probe failure",
				},
				{
					ts: "2026-07-15T07:20:00Z",
					phase: "implement",
					event: "user:prompt",
				},
			]);
		});

		afterAll(() => {
			if (projectDir) rmSync(projectDir, { recursive: true, force: true });
			// DB 侧不清理：唯一 project 名隔离即可（见 plan.md Task 11 决策）。
		});

		it("syncs three platforms end to end and matches hand-computed query expectations", async () => {
			const first = runSync("claude-code", ccTranscript);
			expect(first).toMatchObject({
				ok: true,
				accepted: { events: 8, sessions: 1, requirements: 1 },
			});

			const second = runSync("codex", codexRollout);
			expect(second).toMatchObject({
				ok: true,
				accepted: { events: 0, sessions: 1, requirements: 0 },
			});

			const third = runSync("qoder", qoderTranscript);
			expect(third).toMatchObject({
				ok: true,
				accepted: { events: 0, sessions: 1, requirements: 0 },
			});

			const summary = await query("/summary", { project: projectName });
			expect(summary.status).toBe(200);
			expect(summary.body.health).toMatchObject({
				errors_30d: 1,
				sessions: 3,
			});
			expect(summary.body.delivery).toMatchObject({
				counts_by_size: { small: 1, medium: 0, large: 0, all: 1 },
			});
			expect(summary.body.guardrails).toMatchObject({ first_pass_rate: 1 });
			expect(summary.body.throughput).toMatchObject({
				requirements: 1,
				task_items: 2,
				insertions: 2,
				profile_split: { full: 1, lite: 0 },
			});

			const requirements = await query("/requirements", {
				project: projectName,
			});
			expect(requirements.status).toBe(200);
			expect(requirements.body.count).toBe(1);
			const requirementRows = requirements.body.data as Array<
				Record<string, unknown>
			>;
			expect(requirementRows[0]).toMatchObject({
				task_id: "e2e-req",
				first_pass: true,
				size: "small",
				size_rule: "v1",
				task_items: 2,
				insertions: 2,
			});

			const sessions = await query("/sessions", { project: projectName });
			expect(sessions.status).toBe(200);
			expect(sessions.body.count).toBe(3);
			const sessionRows = sessions.body.data as Array<Record<string, unknown>>;

			const ccRow = sessionRows.find((row) => row.platform === "claude-code");
			expect(ccRow).toMatchObject({
				session_id: "sess-cc-001",
				tokens_input: 360,
				tokens_output: 110,
				tokens_cached: 25,
				tokens_total: 495,
				prompts: 2,
				tool_calls: 1,
			});

			const codexRow = sessionRows.find((row) => row.platform === "codex");
			expect(codexRow).toMatchObject({
				session_id: "codex-session-001",
				tokens_input: 2000,
				tokens_output: 400,
				tokens_cached: 200,
				tokens_reasoning: 120,
				tokens_total: 2720,
				prompts: 2,
			});

			const qoderRow = sessionRows.find((row) => row.platform === "qoder");
			expect(qoderRow).toMatchObject({
				session_id: "sess-qoder-001",
				tokens_input: null,
				chars_in: 12,
				chars_out: 14,
				prompts: 2,
				tool_calls: 1,
			});
		});

		it("stays idempotent on a repeated sync across all three platforms", async () => {
			const repeats = [
				runSync("claude-code", ccTranscript),
				runSync("codex", codexRollout),
				runSync("qoder", qoderTranscript),
			];
			for (const outcome of repeats) {
				expect(outcome).toMatchObject({
					ok: true,
					accepted: { events: 0, requirements: 0 },
				});
			}

			const summary = await query("/summary", { project: projectName });
			expect(summary.body.health).toMatchObject({ errors_30d: 1, sessions: 3 });
			expect(summary.body.delivery).toMatchObject({
				counts_by_size: { small: 1, medium: 0, large: 0, all: 1 },
			});

			const requirements = await query("/requirements", {
				project: projectName,
			});
			expect(requirements.body.count).toBe(1);

			const sessions = await query("/sessions", { project: projectName });
			expect(sessions.body.count).toBe(3);
		});
	},
);
