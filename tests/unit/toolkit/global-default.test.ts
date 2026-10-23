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
import { afterEach, expect, it, vi } from "vitest";
import { createSkillsCommand } from "../../../src/commands/skills.js";

const roots: string[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	process.exitCode = 0;
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

it("installs without a scope into the user directory and preserves automatic invocation", async () => {
	const root = mkdtempSync(join(tmpdir(), "sh-global-default-"));
	roots.push(root);
	const project = join(root, "project");
	const user = join(root, "user");
	mkdirSync(project);
	vi.spyOn(process, "cwd").mockReturnValue(project);
	vi.stubEnv("SUPERHARNESS_USER_HOME", user);
	vi.stubEnv("SUPERHARNESS_HOME", join(root, "state"));
	vi.spyOn(console, "log").mockImplementation(() => {});
	await createSkillsCommand().parseAsync(
		["add", "batch-grill-me", "--agent", "codex", "--yes"],
		{ from: "user" },
	);
	expect(process.exitCode).not.toBe(1);
	expect(existsSync(join(project, ".superharness"))).toBe(false);
	expect(
		readFileSync(
			join(user, ".agents/skills/superharness-batch-grill-me/SKILL.md"),
			"utf8",
		),
	).toContain("policy: agent-auto");
	expect(
		readFileSync(
			join(user, ".agents/skills/superharness-batch-grill-me/SKILL.md"),
			"utf8",
		),
	).not.toContain("In this standalone installation, run only");
});

it("installs the review agent and no collection hook with the selected skills", async () => {
	const root = mkdtempSync(join(tmpdir(), "sh-global-runtime-"));
	roots.push(root);
	const user = join(root, "user");
	vi.stubEnv("SUPERHARNESS_USER_HOME", user);
	vi.stubEnv("SUPERHARNESS_HOME", join(root, "state"));
	vi.spyOn(console, "log").mockImplementation(() => {});
	await createSkillsCommand().parseAsync(
		["add", "batch-grill-me", "--agent", "codex", "--yes"],
		{ from: "user" },
	);
	expect(existsSync(join(user, ".codex/agents/check.toml"))).toBe(true);
	expect(readFileSync(join(user, ".codex/hooks.json"), "utf8")).toContain(
		"context --platform codex",
	);
});

it("installs complete project capabilities when only project knowledge configuration exists", async () => {
	const root = mkdtempSync(join(tmpdir(), "sh-existing-knowledge-"));
	roots.push(root);
	const project = join(root, "project");
	mkdirSync(join(project, ".superharness"), { recursive: true });
	writeFileSync(
		join(project, ".superharness/config.yaml"),
		"project:\n  name: existing-team\n",
	);
	vi.stubEnv("SUPERHARNESS_USER_HOME", join(root, "user"));
	vi.stubEnv("SUPERHARNESS_HOME", join(root, "state"));
	vi.spyOn(console, "log").mockImplementation(() => {});
	await createSkillsCommand().parseAsync(
		[
			"add",
			"batch-grill-me",
			"--agent",
			"codex",
			"--project",
			project,
			"--yes",
		],
		{ from: "user" },
	);
	expect(readFileSync(join(project, ".codex/hooks.json"), "utf8")).toContain(
		"context --platform codex",
	);
	expect(existsSync(join(project, ".codex/agents/check.toml"))).toBe(true);
	expect(
		readFileSync(
			join(project, ".agents/skills/superharness-batch-grill-me/SKILL.md"),
			"utf8",
		),
	).toContain("bin/superharness");
});
