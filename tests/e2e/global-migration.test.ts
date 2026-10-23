import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});
it("previews then migrates managed project skills while preserving project knowledge and user skills", () => {
	const root = mkdtempSync(join(tmpdir(), "sh-migrate-"));
	roots.push(root);
	const project = join(root, "project");
	mkdirSync(project);
	const user = join(root, "user");
	const env = {
		...process.env,
		SUPERHARNESS_USER_HOME: user,
		SUPERHARNESS_HOME: join(root, "state"),
	};
	const run = (args: string[]) =>
		spawnSync(process.execPath, [resolve("dist/index.js"), ...args], {
			cwd: project,
			env,
			encoding: "utf8",
		});
	expect(
		run([
			"skills",
			"add",
			"batch-grill-me",
			"--agent",
			"codex",
			"--project",
			"--yes",
		]).status,
	).toBe(0);
	mkdirSync(join(project, ".superharness/spec"), { recursive: true });
	writeFileSync(join(project, ".superharness/spec/index.md"), "Team knowledge");
	mkdirSync(join(project, ".agents/skills/user-skill"));
	writeFileSync(
		join(project, ".agents/skills/user-skill/SKILL.md"),
		"User skill",
	);
	const preview = run([
		"skills",
		"migrate",
		"--project",
		"--dry-run",
		"--json",
	]);
	expect(preview.status, preview.stderr).toBe(0);
	expect(existsSync(join(user, ".agents/skills"))).toBe(false);
	const applied = run(["skills", "migrate", "--project", "--yes", "--json"]);
	expect(applied.status, applied.stderr).toBe(0);
	expect(
		existsSync(join(project, ".agents/skills/superharness-batch-grill-me")),
	).toBe(false);
	expect(
		existsSync(
			join(user, ".agents/skills/superharness-batch-grill-me/SKILL.md"),
		),
	).toBe(true);
	expect(
		readFileSync(join(project, ".superharness/spec/index.md"), "utf8"),
	).toBe("Team knowledge");
	expect(
		readFileSync(join(project, ".agents/skills/user-skill/SKILL.md"), "utf8"),
	).toBe("User skill");
});
