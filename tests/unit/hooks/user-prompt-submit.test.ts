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
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildBreadcrumb,
	composeTurnContext,
	writeUserPromptTrace,
} from "../../../src/hooks/user-prompt-submit.js";

const tempDirs: string[] = [];
const workflowTemplate = readFileSync(
	fileURLToPath(new URL("../../../templates/workflow.md.hbs", import.meta.url)),
	"utf-8",
);

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function setupProject(phase: string, profile?: string): string {
	const dir = makeTempDir();
	const taskDir = ".superharness/tasks/07-06-x";
	mkdirSync(join(dir, taskDir), { recursive: true });
	writeFileSync(
		join(dir, taskDir, "task.json"),
		JSON.stringify({
			name: "x",
			status: "in_progress",
			phase,
			sprint: { current: 1, total: 3 },
			worktree_path: dir,
			...(profile ? { profile } : {}),
		}),
	);
	writeFileSync(
		join(dir, ".superharness", "workflow.md"),
		"# W\n<!-- [superharness-managed:workflow-states:start] -->\n<!-- [workflow-state:implement]\nPhase: implement\n- [required] Step 0 worktree\n-->\n<!-- [workflow-state:implement@lite]\nPhase: implement lite\n- [required] main-thread direct edit\n-->\n<!-- [workflow-state:check]\nPhase: check\n- [required] single reviewer dual verdicts\n-->\n<!-- [superharness-managed:workflow-states:end] -->\n",
	);
	return dir;
}

describe("buildBreadcrumb", () => {
	it("includes the matching state block and sprint info for implement phase", () => {
		const dir = setupProject("implement");
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("Step 0 worktree");
		expect(breadcrumb).not.toContain("dual verdicts");
		expect(breadcrumb).toContain("Sprint: 1/3");
	});

	it("does not render an item-level active-task line for the shared worktree", () => {
		const dir = setupProject("implement");
		const taskPath = join(dir, ".superharness/tasks/07-06-x/task.json");
		writeFileSync(
			taskPath,
			JSON.stringify({
				name: "x",
				status: "in_progress",
				phase: "implement",
				worktree_path: dir,
				sprint: { current: 2, total: 3 },
				tasks: [{ id: 2, status: "in_progress" }],
			}),
		);

		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("Sprint: 2/3");
		expect(breadcrumb).not.toContain("Active task:");
	});

	it("returns empty string when there is no active task", () => {
		const dir = makeTempDir();
		mkdirSync(join(dir, ".superharness", "tasks"), { recursive: true });
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("returns empty string when task status is completed", () => {
		const dir = setupProject("implement");
		const taskDir = ".superharness/tasks/07-06-x";
		writeFileSync(
			join(dir, taskDir, "task.json"),
			JSON.stringify({
				name: "x",
				status: "completed",
				phase: "implement",
				sprint: { current: 1, total: 3 },
				worktree_path: dir,
			}),
		);
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("returns empty string when task status is discarded", () => {
		const dir = setupProject("implement");
		const taskDir = ".superharness/tasks/07-06-x";
		writeFileSync(
			join(dir, taskDir, "task.json"),
			JSON.stringify({
				name: "x",
				status: "discarded",
				phase: "implement",
				sprint: { current: 1, total: 3 },
				worktree_path: dir,
			}),
		);
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("returns empty string when phase has no matching state block", () => {
		const dir = setupProject("debug");
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("returns empty string when workflow.md does not exist", () => {
		const dir = setupProject("implement");
		rmSync(join(dir, ".superharness", "workflow.md"));
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("returns empty string without throwing when phase contains regex metacharacters", () => {
		const dir = setupProject("implement(");
		expect(() => buildBreadcrumb(dir)).not.toThrow();
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("prefers the @lite block and tags the phase when task profile is lite", () => {
		const dir = setupProject("implement", "lite");
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("main-thread direct edit");
		expect(breadcrumb).not.toContain("Step 0 worktree");
		expect(breadcrumb).toContain("Phase: implement [lite]");
	});

	it("falls back to the base block when the profile block is missing", () => {
		const dir = setupProject("check", "lite");
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("dual verdicts");
		expect(breadcrumb).toContain("Phase: check [lite]");
	});

	it("injects only the real template check contract for Full DAG", () => {
		const dir = setupProject("check", "full");
		writeFileSync(
			join(dir, ".superharness", "workflow.md"),
			workflowTemplate.replaceAll("{{projectName}}", "hook-fixture"),
		);

		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("N implementers + 1 two-axis review");
		expect(breadcrumb).toContain("shell preflight");
		expect(breadcrumb).not.toContain("task review");
		expect(breadcrumb).not.toContain("REVIEW_CAPACITY");
		expect(breadcrumb).not.toContain("legacy Full");
		expect(breadcrumb).not.toContain("capacity=1 Full DAG");
	});

	it("treats profile full as no profile: base block, no phase tag", () => {
		const dir = setupProject("implement", "full");
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("Step 0 worktree");
		expect(breadcrumb).not.toContain("[full]");
		expect(breadcrumb).not.toContain("main-thread direct edit");
	});

	it("does not throw and falls back when profile contains regex metacharacters", () => {
		const dir = setupProject("implement", "li(te");
		expect(() => buildBreadcrumb(dir)).not.toThrow();
		expect(buildBreadcrumb(dir)).toContain("Step 0 worktree");
	});

	it("falls back to the base block with no tag when profile is not a string", () => {
		// setupProject 只接受 string profile，非 string 脏值需手写 task.json
		const dir = setupProject("implement");
		const taskDir = ".superharness/tasks/07-06-x";
		writeFileSync(
			join(dir, taskDir, "task.json"),
			JSON.stringify({
				name: "x",
				status: "in_progress",
				phase: "implement",
				sprint: { current: 1, total: 3 },
				worktree_path: dir,
				profile: 5,
			}),
		);
		expect(() => buildBreadcrumb(dir)).not.toThrow();
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("Step 0 worktree");
		expect(breadcrumb).not.toContain("[5]");
	});

	it("returns empty string when task.json is malformed JSON", () => {
		const dir = setupProject("implement");
		const taskDir = ".superharness/tasks/07-06-x";
		writeFileSync(join(dir, taskDir, "task.json"), "{not json");
		expect(buildBreadcrumb(dir)).toBe("");
	});

	it("truncates oversized state blocks at 2000 characters with a marker", () => {
		const dir = setupProject("implement");
		const bigBlock = `- [required] ${"x".repeat(3000)}`;
		writeFileSync(
			join(dir, ".superharness", "workflow.md"),
			`# W\n<!-- [workflow-state:implement]\n${bigBlock}\n-->\n`,
		);
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("[...truncated]");
		const blockPart = breadcrumb.split("\n").slice(2).join("\n");
		expect(blockPart.length).toBeLessThanOrEqual(
			2000 + "\n[...truncated]".length,
		);
	});

	it("keeps git probe failures off hook stderr", () => {
		const dir = setupProject("plan");
		const stderr = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);

		buildBreadcrumb(dir);

		expect(stderr).not.toHaveBeenCalled();
		stderr.mockRestore();
	});
});

describe("writeUserPromptTrace", () => {
	function setupProject(phase: string): string {
		const dir = mkdtempSync(join(tmpdir(), "sh-ups-"));
		const taskDir = ".superharness/tasks/07-06-demo";
		mkdirSync(join(dir, taskDir), { recursive: true });
		mkdirSync(join(dir, ".superharness", "tasks"), { recursive: true });
		writeFileSync(
			join(dir, ".superharness", "tasks", ".current-task"),
			`${taskDir}\n`,
		);
		writeFileSync(
			join(dir, taskDir, "task.json"),
			`${JSON.stringify({ name: "demo", status: "in_progress", phase })}\n`,
		);
		return dir;
	}

	it("writes user:prompt with current phase and truncated detail", () => {
		const dir = setupProject("implement");
		writeUserPromptTrace(dir, `${"x".repeat(250)}end`);
		const entry = JSON.parse(
			readFileSync(
				join(dir, ".superharness/tasks/07-06-demo", "trace.jsonl"),
				"utf-8",
			).trim(),
		);
		expect(entry.event).toBe("user:prompt");
		expect(entry.phase).toBe("implement");
		expect(entry.detail.length).toBe(200);
		rmSync(dir, { recursive: true, force: true });
	});

	it("writes task traces without item or batch attribution fields", () => {
		const dir = setupProject("implement");
		writeFileSync(
			join(dir, ".superharness/tasks/07-06-demo/task.json"),
			JSON.stringify({
				name: "demo",
				status: "in_progress",
				phase: "implement",
				worktree_path: dir,
				tasks: [{ id: 3, status: "in_progress" }],
			}),
		);

		writeUserPromptTrace(dir, "continue");
		const entry = JSON.parse(
			readFileSync(
				join(dir, ".superharness/tasks/07-06-demo/trace.jsonl"),
				"utf-8",
			).trim(),
		);
		expect(entry).toMatchObject({ event: "user:prompt" });
		expect(entry).not.toHaveProperty("batch");
	});

	it("classifies task notifications as agent events instead of user rework", () => {
		const dir = setupProject("implement");
		writeUserPromptTrace(
			dir,
			"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>Claude API 529</summary></task-notification>",
		);
		const entry = JSON.parse(
			readFileSync(
				join(dir, ".superharness/tasks/07-06-demo", "trace.jsonl"),
				"utf-8",
			).trim(),
		);

		expect(entry).toMatchObject({
			event: "agent:notification",
			taskId: "agent-7",
			status: "failed",
			reason: "provider-529",
			detail: "agent-7 failed: Claude API 529",
		});
	});

	it("writes nothing without active task or with empty prompt", () => {
		const dir = mkdtempSync(join(tmpdir(), "sh-ups-"));
		writeUserPromptTrace(dir, "hello");
		expect(existsSync(join(dir, ".superharness"))).toBe(false);

		const dir2 = setupProject("plan");
		writeUserPromptTrace(dir2, "   ");
		expect(
			existsSync(join(dir2, ".superharness/tasks/07-06-demo", "trace.jsonl")),
		).toBe(false);
		rmSync(dir, { recursive: true, force: true });
		rmSync(dir2, { recursive: true, force: true });
	});

	it("carries profile into user:prompt events for lite tasks", () => {
		const dir = setupProject("implement");
		writeFileSync(
			join(dir, ".superharness/tasks/07-06-demo", "task.json"),
			`${JSON.stringify({ name: "demo", status: "in_progress", phase: "implement", profile: "lite" })}\n`,
		);
		writeUserPromptTrace(dir, "fix it");
		const entry = JSON.parse(
			readFileSync(
				join(dir, ".superharness/tasks/07-06-demo", "trace.jsonl"),
				"utf-8",
			).trim(),
		);
		expect(entry.profile).toBe("lite");
		rmSync(dir, { recursive: true, force: true });
	});

	it("omits the profile key entirely when the task has no profile", () => {
		const dir = setupProject("implement");
		writeUserPromptTrace(dir, "fix it");
		const entry = JSON.parse(
			readFileSync(
				join(dir, ".superharness/tasks/07-06-demo", "trace.jsonl"),
				"utf-8",
			).trim(),
		);
		expect("profile" in entry).toBe(false);
		rmSync(dir, { recursive: true, force: true });
	});
});

describe("composeTurnContext", () => {
	it("joins breadcrumb and learn nudge when the gate fires", () => {
		const dir = setupProject("implement", "lite");
		writeFileSync(
			join(dir, ".superharness", "trace.jsonl"),
			JSON.stringify({
				event: "learn:signal",
				confidence: 0.9,
				detail: "s",
			}),
		);
		const context = composeTurnContext(dir);
		expect(context).toContain("[superharness workflow-state]");
		expect(context).toContain("[LEARN GATE]");
	});

	it("returns breadcrumb only when no signals exist", () => {
		const dir = setupProject("implement", "lite");
		const context = composeTurnContext(dir);
		expect(context).toContain("[superharness workflow-state]");
		expect(context).not.toContain("[LEARN GATE]");
	});

	it("injects the ref of the current project-level user prompt", () => {
		const dir = setupProject("implement", "lite");
		const context = composeTurnContext(dir, "prompt-123");
		expect(context).toContain("[LEARN PROMPT REF]");
		expect(context).toContain("prompt-123");
	});
});

describe("plan phase e2e-gen gate check", () => {
	function setupPlanTask(): { dir: string; taskDir: string } {
		const dir = setupProject("plan");
		const taskDir = join(dir, ".superharness/tasks/07-06-x");
		writeFileSync(join(taskDir, "plan.md"), "# plan");
		return { dir, taskDir };
	}

	it("flags when plan.md exists without e2e-cases.yaml or e2e:skipped trace", () => {
		const { dir } = setupPlanTask();
		expect(buildBreadcrumb(dir)).toContain("[GATE CHECK]");
	});

	it("stays silent when e2e-cases.yaml exists", () => {
		const { dir, taskDir } = setupPlanTask();
		writeFileSync(join(taskDir, "e2e-cases.yaml"), "cases: []");
		expect(buildBreadcrumb(dir)).not.toContain("[GATE CHECK]");
	});

	it("stays silent when trace.jsonl has an e2e:skipped event (legit skip)", () => {
		const { dir, taskDir } = setupPlanTask();
		writeFileSync(
			join(taskDir, "trace.jsonl"),
			'{"ts":"2026-07-15T00:00:00Z","phase":"plan","event":"e2e:skipped","detail":"backend-only change"}\n',
		);
		expect(buildBreadcrumb(dir)).not.toContain("[GATE CHECK]");
	});

	it("stays silent when trace.jsonl has an e2e:gate-passed event (awaiting handoff decision)", () => {
		const { dir, taskDir } = setupPlanTask();
		writeFileSync(
			join(taskDir, "trace.jsonl"),
			'{"ts":"2026-07-15T00:00:00Z","phase":"plan","event":"e2e:gate-passed","detail":"UI change detected"}\n',
		);
		expect(buildBreadcrumb(dir)).not.toContain("[GATE CHECK]");
	});

	it("prompts gate-check semantics without unconditional-invocation wording", () => {
		const { dir } = setupPlanTask();
		const breadcrumb = buildBreadcrumb(dir);
		expect(breadcrumb).toContain("e2e:gate-passed");
		expect(breadcrumb).not.toContain("无条件");
	});
});

describe("complete phase QA", () => {
	it("does not turn completed e2e cases into mandatory qa", () => {
		const dir = setupProject("complete");
		const taskDir = join(dir, ".superharness/tasks/07-06-x");
		writeFileSync(join(taskDir, "e2e-cases.yaml"), "cases: []");

		expect(buildBreadcrumb(dir)).not.toContain("QA 尚未完成");
	});
});
