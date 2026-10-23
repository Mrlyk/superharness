import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { initCommand } from "../../../src/commands/init.js";
import { migrateToGlobal } from "../../../src/toolkit/migrate.js";

it.each(["current"])(
	"migrates %s Runtime agent and hook copies while retaining project specs",
	async (version) => {
		const packageRoot = process.cwd();
		const projectDir = mkdtempSync(join(tmpdir(), "sh-legacy-migrate-"));
		const userDir = mkdtempSync(join(tmpdir(), "sh-legacy-user-"));
		const stateDir = join(userDir, "state");
		vi.stubEnv("SUPERHARNESS_HOME", stateDir);
		vi.stubEnv("SUPERHARNESS_USER_HOME", userDir);
		vi.spyOn(process, "cwd").mockReturnValue(projectDir);
		vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await initCommand.parseAsync(
				["--platforms", "codex", "--skill", "batch-grill-me", "--yes"],
				{ from: "user" },
			);
			expect(existsSync(join(projectDir, ".codex/agents/check.toml"))).toBe(
				true,
			);
			await migrateToGlobal(
				{ projectDir, userDir, stateDir, scope: "project" },
				{ packageRoot, dryRun: false },
			);
			expect(existsSync(join(projectDir, ".codex/agents/check.toml"))).toBe(
				false,
			);
			expect(
				existsSync(join(projectDir, ".codex/hooks/session-start.js")),
			).toBe(false);
			expect(existsSync(join(projectDir, ".superharness/spec"))).toBe(true);
			expect(existsSync(join(userDir, ".codex/agents/check.toml"))).toBe(true);
		} finally {
			vi.restoreAllMocks();
			vi.unstubAllEnvs();
			rmSync(projectDir, { recursive: true, force: true });
			rmSync(userDir, { recursive: true, force: true });
		}
	},
);
