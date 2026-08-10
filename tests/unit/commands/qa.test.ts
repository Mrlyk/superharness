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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	decideQa,
	describeE2eVerifyError,
	e2eVerifyStdio,
	executeAutonomous,
	generateAgentSignal,
	loadQaConfig,
	loadTaskId,
	qaCommand,
	runBuiltinE2e,
	runQa,
	substituteTask,
} from "../../../src/commands/qa.js";
import { readLatestQaEvidence } from "../../../src/utils/qa-evidence.js";
import { renderVerifiedRevisionSet } from "../../../src/utils/revision-set.js";

const TMP_DIR = join(__dirname, "__qa_test_tmp__");

interface QaJsonResult {
	services: Array<{ name: string; status: string; error?: string }>;
	summary: { total_services: number };
}

beforeEach(() => {
	mkdirSync(TMP_DIR, { recursive: true });
});

afterEach(() => {
	rmSync(TMP_DIR, { recursive: true, force: true });
});

async function runQaJson(
	taskDir: string,
	configPath: string,
	extraArgs: string[] = [],
): Promise<QaJsonResult> {
	let output = "";
	const originalWrite = process.stdout.write;
	const originalCwd = process.cwd;
	process.stdout.write = ((chunk: string) => {
		output += chunk;
		return true;
	}) as typeof process.stdout.write;
	process.cwd = () => TMP_DIR;

	try {
		await qaCommand.parseAsync([
			"node",
			"qa",
			"--task",
			taskDir,
			"--config",
			configPath,
			"--json",
			...extraArgs,
		]);
	} finally {
		process.stdout.write = originalWrite;
		process.cwd = originalCwd;
	}

	return JSON.parse(output) as QaJsonResult;
}

describe("loadQaConfig", () => {
	it("returns defaults when file does not exist", () => {
		const config = loadQaConfig(join(TMP_DIR, "nonexistent.yaml"));
		expect(config.max_fix_rounds).toBe(3);
		expect(config.services).toEqual([]);
	});

	it("parses services from yaml", () => {
		const yaml = `
qa:
  max_fix_rounds: 5
  services:
    - name: test-svc
      type: autonomous
      command: echo hi
`;
		writeFileSync(join(TMP_DIR, "config.yaml"), yaml);
		const config = loadQaConfig(join(TMP_DIR, "config.yaml"));
		expect(config.max_fix_rounds).toBe(5);
		expect(config.services).toHaveLength(1);
		expect(config.services[0].name).toBe("test-svc");
	});
});

describe("loadTaskId", () => {
	it("returns task name from task.json", () => {
		writeFileSync(
			join(TMP_DIR, "task.json"),
			JSON.stringify({ name: "my-task" }),
		);
		expect(loadTaskId(TMP_DIR)).toBe("my-task");
	});

	it("falls back to basename when task.json missing", () => {
		expect(loadTaskId(TMP_DIR)).toBe("__qa_test_tmp__");
	});
});

describe("substituteTask", () => {
	it("replaces {task} placeholders", () => {
		expect(substituteTask("echo {task}", "foo")).toBe("echo foo");
		expect(substituteTask("{task}/{task}", "bar")).toBe("bar/bar");
	});
});

describe("generateAgentSignal", () => {
	it("creates a signal with substituted params", () => {
		const result = generateAgentSignal(
			{
				name: "e2e-verify",
				type: "agent",
				skill: "superharness:e2e-verify",
				params: { task: ".superharness/tasks/{task}" },
			},
			"my-task",
		);
		expect(result.status).toBe("signal");
		expect(result.signal?.skill).toBe("superharness:e2e-verify");
		expect(result.signal?.params.task).toBe(".superharness/tasks/my-task");
	});
});

describe("e2eVerifyStdio", () => {
	it("keeps JSON mode machine-readable and interactive mode streaming", () => {
		expect(e2eVerifyStdio(true)).toBe("pipe");
		expect(e2eVerifyStdio(false)).toBe("inherit");
	});
});

describe("describeE2eVerifyError", () => {
	it("returns captured diagnostics in JSON mode", () => {
		const error = Object.assign(new Error("command failed"), {
			stderr: Buffer.from("browser failed to start\n"),
		});

		expect(describeE2eVerifyError(error, true)).toContain(
			"browser failed to start",
		);
		expect(describeE2eVerifyError(error, true)).not.toContain("详见上方");
	});

	it("points interactive users to streamed terminal output", () => {
		expect(describeE2eVerifyError(new Error("command failed"), false)).toBe(
			"e2e verify 进程异常退出（详见上方终端输出）",
		);
	});
});

describe("executeAutonomous non-zero exit handling", () => {
	it("reads output file even when command exits non-zero", () => {
		// 模拟测试框架退出码非零但写了 output 文件
		const outputPath = join(TMP_DIR, "test-output.json");
		writeFileSync(
			outputPath,
			JSON.stringify({ total: 3, passed: 2, failed: 1, issues: [{ id: "x" }] }),
		);
		const taskDir = join(TMP_DIR, "task-autonomous");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({ name: "aut-test" }),
		);

		const result = executeAutonomous(
			{
				name: "test-fail",
				type: "autonomous",
				command: "exit 1",
				output: outputPath,
			},
			"aut-test",
			taskDir,
		);
		// 有 output 数据时应该返回 done，不是 error
		expect(result.status).toBe("done");
		expect(result.result?.total).toBe(3);
		expect(result.result?.passed).toBe(2);
		expect(result.result?.failed).toBe(1);
	});

	it("returns error when command fails and no output file", () => {
		const taskDir = join(TMP_DIR, "task-autonomous2");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({ name: "aut-test2" }),
		);

		const result = executeAutonomous(
			{
				name: "test-crash",
				type: "autonomous",
				command: "exit 1",
			},
			"aut-test2",
			taskDir,
		);
		expect(result.status).toBe("error");
	});
});

describe("qa command service selection", () => {
	it("skips disabled services", async () => {
		const taskDir = join(TMP_DIR, "task-disabled-service");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "task.json"), JSON.stringify({ name: "t0" }));
		const configPath = join(TMP_DIR, "disabled-config.yaml");
		writeFileSync(
			configPath,
			`qa:
  services:
    - name: disabled
      type: agent
      skill: disabled-skill
      enabled: false
`,
		);

		const result = await runQaJson(taskDir, configPath);

		expect(result.services).toEqual([]);
	});

	it("reports unknown service types", async () => {
		const taskDir = join(TMP_DIR, "task-unknown-service");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "task.json"), JSON.stringify({ name: "t0" }));
		const configPath = join(TMP_DIR, "unknown-config.yaml");
		writeFileSync(
			configPath,
			`qa:
  services:
    - name: unknown
      type: unsupported
`,
		);

		const result = await runQaJson(taskDir, configPath);

		expect(result.services[0]).toMatchObject({
			name: "unknown",
			status: "error",
		});
		expect(result.services[0].error).toContain("未知 service type");
	});
});

describe("built-in e2e-verify auto-detection", () => {
	it("attempts e2e-verify when e2e-cases.yaml exists", () => {
		const taskDir = join(TMP_DIR, "task-with-e2e");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "e2e-cases.yaml"), "cases: []");
		writeFileSync(join(taskDir, "task.json"), JSON.stringify({ name: "t1" }));

		let command = "";
		const result = runBuiltinE2e(taskDir, true, ((value: string) => {
			command = value;
			throw Object.assign(new Error("verify failed"), {
				stderr: Buffer.from("browser failed"),
			});
		}) as never);

		expect(command).toContain(`e2e verify --task "${taskDir}"`);
		expect(result).toMatchObject({
			name: "e2e-verify",
			status: "error",
		});
		expect(result?.error).toContain("browser failed");
	});

	it("does NOT inject when e2e-cases.yaml is absent", async () => {
		const taskDir = join(TMP_DIR, "task-no-e2e");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "task.json"), JSON.stringify({ name: "t2" }));

		const configPath = join(TMP_DIR, "config.yaml");
		writeFileSync(configPath, "qa:\n  services: []\n");

		const result = await runQaJson(taskDir, configPath);
		expect(result.services).toHaveLength(0);
		expect(result.summary.total_services).toBe(0);
	});

	it("never filters auto-discovered e2e after entering qa", async () => {
		const taskDir = join(TMP_DIR, "task-filtered");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(join(taskDir, "e2e-cases.yaml"), "cases: []");
		writeFileSync(join(taskDir, "task.json"), JSON.stringify({ name: "t3" }));
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${"c".repeat(40)}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		const configPath = join(TMP_DIR, "config.yaml");
		writeFileSync(configPath, "qa:\n  services: []\n");

		const result = await runQaJson(taskDir, configPath, [
			"--services",
			"other-svc",
		]);
		expect(result.services).toHaveLength(1);
		expect(result.services[0].name).toBe("e2e-verify");
	});

	it("does not reuse a historical run when the current verify writes no result", () => {
		const taskDir = join(TMP_DIR, "task-historical-run");
		const oldRun = join(taskDir, "evals", "run_old");
		mkdirSync(oldRun, { recursive: true });
		writeFileSync(join(taskDir, "e2e-cases.yaml"), "cases: []");
		writeFileSync(
			join(oldRun, "qa-issues.json"),
			JSON.stringify({
				run: { projects: [{ summary: { total: 1, passed: 1, failed: 0 } }] },
			}),
		);

		const result = runBuiltinE2e(taskDir, true, (() => {
			throw new Error("current run crashed before reporting");
		}) as never);

		expect(result).toMatchObject({ name: "e2e-verify", status: "error" });
	});
});

describe("post-complete QA lifecycle", () => {
	it("rejects completed QA with no runnable source before mutating lifecycle evidence", async () => {
		const projectDir = join(TMP_DIR, "no-source-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-no-source-qa",
		);
		mkdirSync(taskDir, { recursive: true });
		const taskPath = join(taskDir, "task.json");
		const verificationPath = join(taskDir, "verification.md");
		const tracePath = join(taskDir, "trace.jsonl");
		const taskContent = JSON.stringify({
			name: "No QA source",
			phase: "complete",
			status: "completed",
		});
		const verificationContent = `- Verified Implementation HEAD: ${"0".repeat(40)}\n`;
		const traceContent = '{"event":"existing"}\n';
		writeFileSync(taskPath, taskContent);
		writeFileSync(verificationPath, verificationContent);
		writeFileSync(tracePath, traceContent);

		await expect(
			runQa(
				{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
				{
					projectDir,
					services: [],
					runBuiltinE2e: () => null,
				},
			),
		).rejects.toThrow("没有可运行的 QA 来源");
		expect(readFileSync(taskPath, "utf-8")).toBe(taskContent);
		expect(readFileSync(verificationPath, "utf-8")).toBe(verificationContent);
		expect(readFileSync(tracePath, "utf-8")).toBe(traceContent);
	});

	it("keeps assertion failures out of summary.failed while persisting them", async () => {
		const projectDir = join(TMP_DIR, "assertion-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-assertion-qa",
		);
		const head = "1".repeat(40);
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({ name: "Assertion QA", phase: "complete" }),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${head}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		const result = await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
			{
				projectDir,
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				executeService: () => ({
					name: "check",
					type: "test",
					status: "done",
					result: { total: 2, passed: 0, failed: 2, issues: [] },
				}),
				runBuiltinE2e: () => null,
			},
		);

		expect(result).toMatchObject({ verdict: "fail", summary: { failed: 0 } });
		expect(readLatestQaEvidence(taskDir, head)).toMatchObject({
			verdict: "fail",
			failed: 2,
		});
	});

	it("counts service errors in both public summary and QA evidence", async () => {
		const projectDir = join(TMP_DIR, "error-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-error-qa",
		);
		const head = "2".repeat(40);
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({ name: "Error QA", phase: "complete" }),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${head}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		const result = await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
			{
				projectDir,
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				executeService: () => ({
					name: "check",
					type: "test",
					status: "error",
					error: "service unavailable",
				}),
				runBuiltinE2e: () => null,
			},
		);

		expect(result).toMatchObject({ verdict: "error", summary: { failed: 1 } });
		expect(readLatestQaEvidence(taskDir, head)).toMatchObject({
			verdict: "error",
			failed: 1,
		});
	});

	it("allows completed QA when auto-discovered E2E is the only source", async () => {
		const projectDir = join(TMP_DIR, "e2e-only-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-e2e-only-qa",
		);
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({ name: "E2E-only QA", phase: "complete" }),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${"3".repeat(40)}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");
		writeFileSync(join(taskDir, "e2e-cases.yaml"), "cases: []\n");

		const result = await runQa(
			{
				taskDir,
				configPath: join(TMP_DIR, "missing.yaml"),
				services: "other-service",
			},
			{
				projectDir,
				services: [],
				runBuiltinE2e: () => ({
					name: "e2e-verify",
					type: "builtin",
					status: "done",
					result: { total: 1, passed: 1, failed: 0, issues: [] },
				}),
			},
		);

		expect(result.services).toMatchObject([
			{ name: "e2e-verify", status: "done" },
		]);
		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "complete" });
	});

	it("enters qa only when qa is explicitly invoked, records the verified implementation head, and completes on pass", async () => {
		const projectDir = join(TMP_DIR, "project");
		const taskDir = join(projectDir, ".superharness", "tasks", "07-29-post-qa");
		mkdirSync(taskDir, { recursive: true });
		const head = "a".repeat(40);
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({
				name: "Post-complete QA lifecycle",
				phase: "complete",
				status: "completed",
			}),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${head}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		const result = await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml"), jsonMode: true },
			{
				projectDir,
				executeService: () => ({
					name: "check",
					type: "test",
					status: "done",
					result: { total: 1, passed: 1, failed: 0, issues: [] },
				}),
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				runBuiltinE2e: () => null,
			},
		);

		expect(result).toMatchObject({
			implementation_head: head,
			verdict: "pass",
		});
		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "complete", status: "completed" });
		expect(readFileSync(join(taskDir, "verification.md"), "utf-8")).toContain(
			`implementation_head: ${head}`,
		);
		const trace = readFileSync(join(taskDir, "trace.jsonl"), "utf-8");
		expect(trace).toContain('"event":"qa:result"');
	});

	it("returns a completion telemetry warning while preserving a passing QA verdict", async () => {
		// 必须在仓库外：warning 依赖 prepareCompletionBundle 对非 git 目录抛错，
		// 仓库内的 projectDir 会解析到宿主 .git 而不抛
		const projectDir = mkdtempSync(join(tmpdir(), "sh-qa-warning-"));
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-warning-qa",
		);
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(projectDir, ".superharness", "config.yaml"),
			"project:\n  name: warning-project\ntelemetry:\n  enabled: true\n  endpoint: http://fake\n  api_key: key\n",
		);
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({
				name: "QA warning",
				phase: "complete",
				status: "completed",
			}),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${"d".repeat(40)}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		const result = await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
			{
				projectDir,
				executeService: () => ({
					name: "check",
					type: "test",
					status: "done",
					result: { total: 1, passed: 1, failed: 0, issues: [] },
				}),
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				runBuiltinE2e: () => null,
			},
		);

		expect(result).toMatchObject({
			verdict: "pass",
			warning: expect.stringContaining("completion telemetry deferred"),
		});
		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "complete", status: "completed" });
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("records v2 QA evidence with every verified repository head", async () => {
		const projectDir = join(TMP_DIR, "multi-repository-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"08-03-multi-qa",
		);
		const primaryHead = "1".repeat(40);
		const backendHead = "2".repeat(40);
		const revisionSet = {
			primary_repo: "primary",
			repositories: {
				primary: { path: ".", head: primaryHead },
				backend: { path: "../backend", head: backendHead },
			},
		};
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({ name: "Multi repository QA", phase: "complete" }),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			renderVerifiedRevisionSet("# Verification\n", revisionSet),
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
			{
				projectDir,
				executeService: () => ({
					name: "check",
					type: "test",
					status: "done",
					result: { total: 1, passed: 1, failed: 0, issues: [] },
				}),
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				runBuiltinE2e: () => null,
			},
		);

		expect(readLatestQaEvidence(taskDir, revisionSet)).toMatchObject({
			schema_version: "qa-evidence/v2",
			implementation_heads: revisionSet.repositories,
		});
	});

	it("keeps failed qa in qa until an explicit decision", async () => {
		const projectDir = join(TMP_DIR, "decision-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-decision-qa",
		);
		mkdirSync(taskDir, { recursive: true });
		const head = "b".repeat(40);
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({
				name: "Accept failed QA risk",
				phase: "complete",
				status: "completed",
			}),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${head}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");

		await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
			{
				projectDir,
				executeService: () => ({
					name: "check",
					type: "test",
					status: "done",
					result: { total: 1, passed: 0, failed: 1, issues: [] },
				}),
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				runBuiltinE2e: () => null,
			},
		);

		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "qa" });
		decideQa({ taskDir, decision: "accept-risk", projectDir });
		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "complete" });
	});

	it("records fix before returning to implement", async () => {
		const projectDir = join(TMP_DIR, "fix-project");
		const taskDir = join(projectDir, ".superharness", "tasks", "07-29-fix-qa");
		const head = "f".repeat(40);
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			JSON.stringify({
				name: "Fix failed QA issues",
				phase: "complete",
				status: "completed",
			}),
		);
		writeFileSync(
			join(taskDir, "verification.md"),
			`- Verified Implementation HEAD: ${head}\n`,
		);
		writeFileSync(join(taskDir, "trace.jsonl"), "");
		const issueSource = join(taskDir, "qa-results-check.json");
		writeFileSync(
			issueSource,
			JSON.stringify({ issues: [{ id: "Q1", message: "failed check" }] }),
		);
		await runQa(
			{ taskDir, configPath: join(TMP_DIR, "missing.yaml") },
			{
				projectDir,
				executeService: () => ({
					name: "check",
					type: "test",
					status: "done",
					result: { total: 1, passed: 0, failed: 1, issues: [] },
					output_file: issueSource,
				}),
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				runBuiltinE2e: () => null,
			},
		);

		decideQa({ taskDir, decision: "fix", projectDir });
		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "implement" });
		expect(readFileSync(join(taskDir, "verification.md"), "utf-8")).toContain(
			"decision: fix",
		);
		expect(readFileSync(join(taskDir, "verification.md"), "utf-8")).toContain(
			"qa-results-check.json",
		);
	});
});
