import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	detectHookHost,
	getProjectDir,
	hooksDisabled,
	parseStdinPayload,
	resolveActiveTask,
	resolveTaskRuntimeContext,
	shouldYieldToCursor,
	writeTrace,
} from "../../../src/hooks/shared.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("detectHookHost", () => {
	it("returns cursor for scripts installed under .cursor/", () => {
		expect(detectHookHost("/p/.cursor/hooks/session-start.js")).toBe("cursor");
	});
	it("returns claude for scripts installed under .claude/", () => {
		expect(detectHookHost("/p/.claude/hooks/session-start.js")).toBe("claude");
	});
	it("returns claude for scripts installed under other platform dirs such as .codex/", () => {
		expect(detectHookHost("/p/.codex/hooks/session-start.js")).toBe("claude");
	});
});

describe("shouldYieldToCursor", () => {
	it("returns true for .claude/ scripts when CURSOR_PROJECT_DIR is set", () => {
		expect(
			shouldYieldToCursor("/p/.claude/hooks/user-prompt-submit.js", {
				CURSOR_PROJECT_DIR: "/p",
			}),
		).toBe(true);
	});
	it("returns true for .claude/ scripts when CURSOR_VERSION is set", () => {
		expect(
			shouldYieldToCursor("/p/.claude/hooks/user-prompt-submit.js", {
				CURSOR_VERSION: "2.5",
			}),
		).toBe(true);
	});
	it("returns false when no Cursor signal is present", () => {
		expect(shouldYieldToCursor("/p/.claude/hooks/x.js", {})).toBe(false);
	});
	it("returns false for .cursor/ scripts even with Cursor signal", () => {
		expect(
			shouldYieldToCursor("/p/.cursor/hooks/x.js", {
				CURSOR_VERSION: "2.5",
			}),
		).toBe(false);
	});
});

describe("hooksDisabled", () => {
	it("returns true when SUPERHARNESS_HOOKS=0", () => {
		vi.stubEnv("SUPERHARNESS_HOOKS", "0");
		expect(hooksDisabled()).toBe(true);
	});
	it("returns false when unset", () => {
		expect(hooksDisabled()).toBe(false);
	});
});

describe("parseStdinPayload", () => {
	it("returns null for empty string", () => {
		expect(parseStdinPayload("")).toBeNull();
	});
	it("returns null for invalid JSON", () => {
		expect(parseStdinPayload("{not json")).toBeNull();
	});
	it("returns null for non-object JSON such as arrays", () => {
		expect(parseStdinPayload("[1,2]")).toBeNull();
	});
	it("returns the parsed object for valid JSON objects", () => {
		expect(parseStdinPayload('{"cwd":"/a"}')).toEqual({ cwd: "/a" });
	});
});

describe("getProjectDir", () => {
	it("prefers input.cwd", () => {
		vi.stubEnv("CLAUDE_PROJECT_DIR", "/from-env");
		expect(getProjectDir({ cwd: "/from-input" })).toBe("/from-input");
	});
	it("falls back to CLAUDE_PROJECT_DIR", () => {
		vi.stubEnv("CLAUDE_PROJECT_DIR", "/from-env");
		expect(getProjectDir({})).toBe("/from-env");
	});
	it("falls back to process.cwd() when nothing is set", () => {
		vi.stubEnv("CLAUDE_PROJECT_DIR", "");
		vi.stubEnv("CURSOR_PROJECT_DIR", "");
		// 用无 .superharness 祖先的临时目录做 cwd，避免命中仓库外的安装目录
		const dir = mkdtempSync(join(tmpdir(), "sh-cwd-"));
		const original = process.cwd();
		process.chdir(dir);
		try {
			expect(getProjectDir({})).toBe(process.cwd());
		} finally {
			process.chdir(original);
		}
	});
	it("resolves the project root when a hook reports a nested cwd", () => {
		const projectDir = makeTempDir();
		const nestedDir = join(projectDir, "src", "feature");
		mkdirSync(join(projectDir, ".superharness"), { recursive: true });
		mkdirSync(nestedDir, { recursive: true });
		expect(getProjectDir({ cwd: nestedDir })).toBe(projectDir);
	});
});

describe("resolveActiveTask", () => {
	function writeTask(
		dir: string,
		name: string,
		task: Record<string, unknown>,
	): string {
		const rel = join(".superharness", "tasks", name);
		mkdirSync(join(dir, rel), { recursive: true });
		writeFileSync(join(dir, rel, "task.json"), JSON.stringify(task));
		return rel;
	}

	it("returns null when the tasks directory is missing", () => {
		const dir = makeTempDir();
		expect(resolveActiveTask(dir)).toBeNull();
	});

	it("matches the task whose worktree_path equals projectDir", () => {
		const dir = makeTempDir();
		const other = makeTempDir();
		writeTask(dir, "07-06-a", {
			status: "in_progress",
			worktree_path: dir,
		});
		writeTask(dir, "07-06-b", {
			status: "in_progress",
			worktree_path: other,
		});
		expect(resolveActiveTask(dir)).toBe(
			join(".superharness", "tasks", "07-06-a"),
		);
	});

	it("ignores item-level worktree paths and matches on the task-level path only", () => {
		const itemWorktree = makeTempDir();
		const dir = makeTempDir();
		const taskDir = writeTask(dir, "08-03-dag", {
			status: "in_progress",
			phase: "implement",
			worktree_path: dir,
			tasks: [{ id: 1, status: "in_progress", worktree_path: itemWorktree }],
		});

		expect(resolveTaskRuntimeContext(dir)).toEqual({ taskDir });
		expect(resolveTaskRuntimeContext(itemWorktree)).toBeNull();
	});

	it("returns null when multiple active tasks claim the same worktree", () => {
		const dir = makeTempDir();
		writeTask(dir, "08-03-a", {
			status: "in_progress",
			worktree_path: dir,
		});
		writeTask(dir, "08-03-b", {
			status: "in_progress",
			worktree_path: dir,
		});

		expect(resolveTaskRuntimeContext(dir)).toBeNull();
	});

	it("falls back to the single candidate without worktree_path", () => {
		const dir = makeTempDir();
		const other = makeTempDir();
		writeTask(dir, "07-06-a", {
			status: "in_progress",
			worktree_path: other,
		});
		writeTask(dir, "07-06-b", { status: "planning", worktree_path: null });
		expect(resolveActiveTask(dir)).toBe(
			join(".superharness", "tasks", "07-06-b"),
		);
	});

	it("returns null when multiple candidates lack worktree_path", () => {
		const dir = makeTempDir();
		writeTask(dir, "07-06-a", { status: "planning", worktree_path: null });
		writeTask(dir, "07-06-b", { status: "planning" });
		expect(resolveActiveTask(dir)).toBeNull();
	});

	it("ignores completed tasks", () => {
		const dir = makeTempDir();
		writeTask(dir, "07-06-a", { status: "completed", worktree_path: dir });
		expect(resolveActiveTask(dir)).toBeNull();
	});

	it("ignores discarded tasks", () => {
		const dir = makeTempDir();
		writeTask(dir, "07-06-a", { status: "discarded", worktree_path: dir });
		expect(resolveActiveTask(dir)).toBeNull();
	});

	it("excludes tasks whose worktree_path no longer exists", () => {
		const dir = makeTempDir();
		writeTask(dir, "07-06-a", {
			status: "in_progress",
			worktree_path: join(dir, "gone"),
		});
		expect(resolveActiveTask(dir)).toBeNull();
	});

	it("skips directories with invalid task.json", () => {
		const dir = makeTempDir();
		const rel = join(".superharness", "tasks", "07-06-bad");
		mkdirSync(join(dir, rel), { recursive: true });
		writeFileSync(join(dir, rel, "task.json"), "{not json");
		writeTask(dir, "07-06-ok", { status: "planning", worktree_path: null });
		expect(resolveActiveTask(dir)).toBe(
			join(".superharness", "tasks", "07-06-ok"),
		);
	});
});

describe("writeTrace", () => {
	it("appends a jsonl line when the directory exists", () => {
		const dir = makeTempDir();
		const taskDir = ".superharness/tasks/07-06-x";
		mkdirSync(join(dir, taskDir), { recursive: true });
		writeTrace({
			projectDir: dir,
			taskDir,
			phase: "check",
			event: "e",
			detail: "d",
		});
		const line = readFileSync(
			join(dir, taskDir, "trace.jsonl"),
			"utf-8",
		).trim();
		expect(JSON.parse(line)).toMatchObject({
			phase: "check",
			event: "e",
			detail: "d",
		});
	});
	it("does not throw when the directory is missing", () => {
		expect(() =>
			writeTrace({
				projectDir: "/nonexistent",
				taskDir: "x",
				phase: "p",
				event: "e",
				detail: "d",
			}),
		).not.toThrow();
	});
});

describe("writeTrace optional fields", () => {
	it("writes task/batch/round/ref when provided", () => {
		const dir = mkdtempSync(join(tmpdir(), "sh-trace-"));
		mkdirSync(join(dir, "t"), { recursive: true });
		writeTrace({
			projectDir: dir,
			taskDir: "t",
			phase: "check",
			event: "task-reviewer:verdict",
			detail: "SPEC=PASS QUALITY=PASS",
			task: 3,
			round: 2,
			ref: "sdd/review-package-3.md",
		});
		const line = readFileSync(join(dir, "t", "trace.jsonl"), "utf-8").trim();
		const entry = JSON.parse(line);
		expect(entry.task).toBe(3);
		expect(entry).not.toHaveProperty("batch");
		expect(entry.round).toBe(2);
		expect(entry.ref).toBe("sdd/review-package-3.md");
		rmSync(dir, { recursive: true, force: true });
	});

	it("omits keys for undefined optional fields", () => {
		const dir = mkdtempSync(join(tmpdir(), "sh-trace-"));
		mkdirSync(join(dir, "t"), { recursive: true });
		writeTrace({
			projectDir: dir,
			taskDir: "t",
			phase: "implement",
			event: "implement:start",
			detail: "Dispatching implement subagent",
		});
		const entry = JSON.parse(
			readFileSync(join(dir, "t", "trace.jsonl"), "utf-8").trim(),
		);
		expect("task" in entry).toBe(false);
		expect("round" in entry).toBe(false);
		expect("ref" in entry).toBe(false);
		rmSync(dir, { recursive: true, force: true });
	});
});
