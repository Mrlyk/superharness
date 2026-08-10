import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTelemetryConfig } from "../../../src/telemetry/config.js";

describe("loadTelemetryConfig", () => {
	let projectDir: string;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-config-"));
		mkdirSync(join(projectDir, ".superharness"), { recursive: true });
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	function writeConfig(content: string): void {
		writeFileSync(join(projectDir, ".superharness", "config.yaml"), content);
	}

	it("returns null without telemetry section", () => {
		writeConfig("qa:\n  max_fix_rounds: 3\n");
		expect(loadTelemetryConfig(projectDir)).toBeNull();
	});

	it("returns null when disabled", () => {
		writeConfig(
			[
				"project:",
				"  name: canonical-project",
				"platforms:",
				"  - claude-code",
				"  - codex",
				"telemetry:",
				"  enabled: false",
				"  endpoint: http://localhost:8000/api/v1/telemetry",
				"  api_key: team-key",
				"",
			].join("\n"),
		);
		expect(loadTelemetryConfig(projectDir)).toBeNull();
	});

	it("parses enabled config with coverage", () => {
		writeConfig(
			[
				"project:",
				"  name: canonical-project",
				"platforms:",
				"  - claude-code",
				"  - codex",
				"telemetry:",
				"  enabled: true",
				"  endpoint: http://localhost:8000/api/v1/telemetry",
				"  api_key: team-key",
				"  coverage:",
				"    command: npm run coverage",
				"    lcov_path: coverage/lcov.info",
				"",
			].join("\n"),
		);
		// command 是文档性声明，CLI 不解析（计划决策 4）；只取 lcov_path。
		expect(loadTelemetryConfig(projectDir)).toEqual({
			enabled: true,
			endpoint: "http://localhost:8000/api/v1/telemetry",
			apiKey: "team-key",
			projectName: "canonical-project",
			platforms: ["claude-code", "codex"],
			coverage: {
				lcovPath: "coverage/lcov.info",
			},
		});
	});

	it("uses project.name and filters configured platforms", () => {
		writeConfig(
			[
				"project:",
				"  name: canonical-project",
				"platforms:",
				"  - claude-code",
				"  - ''",
				"  - 42",
				"  - codex",
				"telemetry:",
				"  enabled: true",
				"  endpoint: http://localhost:8000/api/v1/telemetry",
				"  api_key: team-key",
				"",
			].join("\n"),
		);

		expect(loadTelemetryConfig(projectDir)).toMatchObject({
			projectName: "canonical-project",
			platforms: ["claude-code", "codex"],
		});
	});

	it("uses the base checkout name for Git worktrees and its own name outside Git", () => {
		writeConfig(
			[
				"telemetry:",
				"  enabled: true",
				"  endpoint: http://localhost:8000/api/v1/telemetry",
				"  api_key: team-key",
				"",
			].join("\n"),
		);
		execFileSync("git", ["init", "-q"], { cwd: projectDir });
		execFileSync("git", ["config", "user.email", "test@example.com"], {
			cwd: projectDir,
		});
		execFileSync("git", ["config", "user.name", "Test"], { cwd: projectDir });
		writeFileSync(join(projectDir, "README.md"), "fixture\n");
		execFileSync("git", ["add", "README.md"], { cwd: projectDir });
		execFileSync("git", ["commit", "-qm", "fixture"], { cwd: projectDir });
		const worktreeDir = mkdtempSync(join(tmpdir(), "sh-telemetry-linked-"));
		rmSync(worktreeDir, { recursive: true, force: true });
		execFileSync("git", ["worktree", "add", "-q", worktreeDir], {
			cwd: projectDir,
		});
		mkdirSync(join(worktreeDir, ".superharness"), { recursive: true });
		writeFileSync(
			join(worktreeDir, ".superharness", "config.yaml"),
			[
				"telemetry:",
				"  enabled: true",
				"  endpoint: http://localhost:8000/api/v1/telemetry",
				"  api_key: team-key",
				"",
			].join("\n"),
		);

		try {
			expect(loadTelemetryConfig(projectDir)?.projectName).toBe(
				basename(projectDir),
			);
			expect(loadTelemetryConfig(worktreeDir)?.projectName).toBe(
				basename(projectDir),
			);
		} finally {
			execFileSync("git", ["worktree", "remove", "--force", worktreeDir], {
				cwd: projectDir,
			});
		}

		const nonGitDir = mkdtempSync(join(tmpdir(), "sh-telemetry-non-git-"));
		mkdirSync(join(nonGitDir, ".superharness"), { recursive: true });
		writeFileSync(
			join(nonGitDir, ".superharness", "config.yaml"),
			[
				"telemetry:",
				"  enabled: true",
				"  endpoint: http://localhost:8000/api/v1/telemetry",
				"  api_key: team-key",
				"",
			].join("\n"),
		);
		try {
			expect(loadTelemetryConfig(nonGitDir)?.projectName).toBe(
				basename(nonGitDir),
			);
		} finally {
			rmSync(nonGitDir, { recursive: true, force: true });
		}
	});

	it("returns null when config.yaml is missing", () => {
		expect(loadTelemetryConfig(projectDir)).toBeNull();
	});

	it("returns null when yaml is malformed", () => {
		writeConfig("telemetry:\n  enabled: true\n  endpoint: [unterminated\n");
		expect(loadTelemetryConfig(projectDir)).toBeNull();
	});

	it("returns null when enabled but endpoint or api_key missing", () => {
		writeConfig(["telemetry:", "  enabled: true", ""].join("\n"));
		expect(loadTelemetryConfig(projectDir)).toBeNull();
	});
});
