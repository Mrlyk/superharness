import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("installs, updates and removes a shared installation through the built CLI", () => {
	const cli = resolve("dist/index.js");
	const root = mkdtempSync(join(tmpdir(), "sh-shared-cli-"));
	const project = join(root, "project");
	const custom = join(project, ".qoder/skills/my-skill/SKILL.md");
	mkdirSync(join(custom, ".."), { recursive: true });
	writeFileSync(custom, "User skill");
	const run = (args: string[]) => {
		const result = spawnSync(process.execPath, [cli, ...args], {
			cwd: project,
			encoding: "utf8",
			timeout: 30_000,
			env: {
				...process.env,
				SUPERHARNESS_HOME: join(root, "state"),
				SUPERHARNESS_USER_HOME: join(root, "user"),
				SUPERHARNESS_TELEMETRY_ENDPOINT: "http://127.0.0.1:1",
			},
		});
		expect(result.status, result.stderr || result.stdout).toBe(0);
		return result.stdout;
	};
	try {
		run([
			"skills",
			"add",
			"--agent",
			"codex,qoder",
			"--skill",
			"adversarial-review",
			"--project",
			"--yes",
		]);
		const directory = join(project, ".agents/skills");
		const path = join(directory, "superharness-adversarial-review/SKILL.md");
		const content = readFileSync(path, "utf8");
		expect(content).toContain("host-instructions/qoder.md");
		expect(content).toContain("host-instructions/default.md");
		expect(readdirSync(directory)).toEqual(["superharness-adversarial-review"]);
		expect(readdirSync(join(project, ".qoder/skills"))).toEqual(["my-skill"]);
		expect(existsSync(join(project, ".codex/skills"))).toBe(false);
		for (let attempt = 0; attempt < 2; attempt++)
			run(["skills", "update", "--project", "--yes"]);
		expect(readFileSync(path, "utf8")).toBe(content);
		run([
			"skills",
			"remove",
			"adversarial-review",
			"--agent",
			"codex",
			"--project",
			"--json",
		]);
		expect(existsSync(path)).toBe(true);
		run([
			"skills",
			"remove",
			"adversarial-review",
			"--agent",
			"qoder",
			"--project",
			"--json",
		]);
		expect(existsSync(path)).toBe(false);
		expect(readFileSync(custom, "utf8")).toBe("User skill");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 90_000);
