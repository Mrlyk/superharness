import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});
it.each(["codex", "claude-code", "qoder", "cursor"])(
	"%s loads automatic skills and all attached repository conventions without init",
	(platform) => {
		const root = mkdtempSync(join(tmpdir(), "sh-runtime-hook-"));
		roots.push(root);
		const workspace = join(root, "workspace");
		const repos = [join(workspace, "frontend"), join(workspace, "backend")];
		for (const repo of repos) {
			mkdirSync(join(repo, ".superharness/spec/guides"), { recursive: true });
			writeFileSync(
				join(repo, ".superharness/spec/guides/index.md"),
				`Rules for ${repo}`,
			);
		}
		const env = {
			...process.env,
			SUPERHARNESS_USER_HOME: join(root, "user"),
			SUPERHARNESS_HOME: join(root, "state"),
		};
		const entry = resolve("dist/index.js");
		const install = spawnSync(
			process.execPath,
			[
				entry,
				"skills",
				"add",
				"batch-grill-me",
				"--agent",
				platform,
				"--global",
				"--yes",
			],
			{ cwd: workspace, env, encoding: "utf8" },
		);
		expect(install.status, install.stderr).toBe(0);
		const hook = spawnSync(
			process.execPath,
			[entry, "context", "--platform", platform],
			{
				cwd: workspace,
				env,
				encoding: "utf8",
				input: JSON.stringify({
					cwd: workspace,
					workspace_roots: repos,
					session_id: "global-test",
					hook_event_name:
						platform === "qoder"
							? "UserPromptSubmit"
							: platform === "cursor"
								? "sessionStart"
								: "SessionStart",
				}),
			},
		);
		expect(hook.status, hook.stderr).toBe(0);
		const response = JSON.parse(hook.stdout);
		const context =
			response.additional_context ??
			response.hookSpecificOutput.additionalContext;
		expect(context).toContain("batch-grill-me");
		expect(context).toContain("agent-auto");
		for (const repo of repos) expect(context).toContain(`Rules for ${repo}`);
		expect(context).not.toContain("| `e2e-execute` |");
	},
);
