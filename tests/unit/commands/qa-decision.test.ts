import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideQa, qaCommand, runQa } from "../../../src/commands/qa.js";
import { readLatestQaEvidence } from "../../../src/utils/qa-evidence.js";
import { renderVerifiedRevisionSet } from "../../../src/utils/revision-set.js";

const TMP_DIR = join(__dirname, "__qa_decision_test_tmp__");

beforeEach(() => mkdirSync(TMP_DIR, { recursive: true }));
afterEach(() => rmSync(TMP_DIR, { recursive: true, force: true }));

async function createFailedQa(taskDir: string, projectDir: string) {
	const head = "9".repeat(40);
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify({
			name: "Human-readable task name",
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
}

function snapshotTask(taskDir: string) {
	return ["task.json", "verification.md", "trace.jsonl"].map((file) =>
		readFileSync(join(taskDir, file), "utf-8"),
	);
}

describe("QA decision validation", () => {
	it("rejects an invalid decideQa value before evidence or lifecycle writes", async () => {
		const projectDir = join(TMP_DIR, "invalid-api-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-invalid-api",
		);
		await createFailedQa(taskDir, projectDir);
		const before = snapshotTask(taskDir);

		expect(() =>
			decideQa({
				taskDir,
				decision: "ship-it" as "fix",
				projectDir,
			}),
		).toThrow("Invalid QA decision: ship-it");
		expect(snapshotTask(taskDir)).toEqual(before);
	});

	it("rejects an invalid --decision before evidence or lifecycle writes", async () => {
		const projectDir = join(TMP_DIR, "invalid-cli-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"07-29-invalid-cli",
		);
		await createFailedQa(taskDir, projectDir);
		const before = snapshotTask(taskDir);
		qaCommand.exitOverride();

		await expect(
			qaCommand.parseAsync([
				"node",
				"qa",
				"--task",
				taskDir,
				"--decision",
				"ship-it",
			]),
		).rejects.toThrow();
		expect(snapshotTask(taskDir)).toEqual(before);
	});

	it("keeps the complete v2 revision set on a decision and rejects external repository drift", async () => {
		const projectDir = join(TMP_DIR, "multi-revision-project");
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"08-03-multi-decision",
		);
		const primaryHead = "a".repeat(40);
		const backendHead = "b".repeat(40);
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
			JSON.stringify({ name: "Multi revision decision", phase: "complete" }),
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
					result: { total: 1, passed: 0, failed: 1, issues: [] },
				}),
				services: [{ name: "check", type: "managed", endpoint: "unused" }],
				runBuiltinE2e: () => null,
			},
		);

		const decision = decideQa({ taskDir, decision: "fix", projectDir });
		expect(decision).toMatchObject({
			schema_version: "qa-evidence/v2",
			implementation_heads: revisionSet.repositories,
		});
		expect(readLatestQaEvidence(taskDir, revisionSet)).toMatchObject({
			decision: "fix",
			implementation_heads: revisionSet.repositories,
		});
		writeFileSync(
			join(taskDir, "verification.md"),
			renderVerifiedRevisionSet(
				readFileSync(join(taskDir, "verification.md"), "utf-8"),
				{
					...revisionSet,
					repositories: {
						...revisionSet.repositories,
						backend: { path: "../backend", head: "c".repeat(40) },
					},
				},
			),
		);
		expect(
			readLatestQaEvidence(taskDir, {
				...revisionSet,
				repositories: {
					...revisionSet.repositories,
					backend: { path: "../backend", head: "c".repeat(40) },
				},
			}),
		).toBeNull();
	});

	it("returns a completion telemetry warning while accepting QA risk", async () => {
		// 必须在仓库外：warning 依赖 prepareCompletionBundle 对非 git 目录抛错，
		// 仓库内的 projectDir 会解析到宿主 .git 而不抛
		const projectDir = mkdtempSync(join(tmpdir(), "sh-qa-warning-decision-"));
		const taskDir = join(
			projectDir,
			".superharness",
			"tasks",
			"08-03-warning-decision",
		);
		await createFailedQa(taskDir, projectDir);
		writeFileSync(
			join(projectDir, ".superharness", "config.yaml"),
			"project:\n  name: warning-decision-project\ntelemetry:\n  enabled: true\n  endpoint: http://fake\n  api_key: key\n",
		);

		const decision = decideQa({
			taskDir,
			decision: "accept-risk",
			projectDir,
		});

		expect(decision).toMatchObject({
			decision: "accept-risk",
			warning: expect.stringContaining("completion telemetry deferred"),
		});
		expect(
			JSON.parse(readFileSync(join(taskDir, "task.json"), "utf-8")),
		).toMatchObject({ phase: "complete", status: "completed" });
		rmSync(projectDir, { recursive: true, force: true });
	});
});
