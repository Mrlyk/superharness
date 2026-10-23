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
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initCommand } from "../../../src/commands/init.js";
import {
	PROJECT_UPDATE_API_VERSION,
	applyProjectUpdate,
} from "../../../src/internal/update-project.js";

const { confirmMock } = vi.hoisted(() => ({
	confirmMock: vi.fn(),
}));

vi.mock("../../../src/utils/prompt.js", () => ({ confirm: confirmMock }));

describe("3.0 project update", () => {
	let projectDir: string;
	let originalCwd: string;
	let logSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		originalCwd = process.cwd();
		projectDir = mkdtempSync(join(tmpdir(), "sh-update-v3-"));
		process.chdir(projectDir);
		vi.stubEnv("SUPERHARNESS_HOME", join(projectDir, "state"));
		vi.stubEnv("SUPERHARNESS_USER_HOME", join(projectDir, "user"));
		logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		confirmMock.mockReset();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		process.chdir(originalCwd);
		rmSync(projectDir, { recursive: true, force: true });
		logSpy.mockRestore();
	});

	it("updates a selective Runtime twice without adding skills on existing or newly requested platforms", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"codex",
			"--skill",
			"batch-grill-me",
		]);
		const directory = join(projectDir, ".agents/skills");
		const before = readdirSync(directory);
		const ignorePath = join(projectDir, ".superharness/.gitignore");
		writeFileSync(ignorePath, "# User cache\ncustom-cache/\nworkspace/repo/\n");
		await applyProjectUpdate({ force: false, yes: true, platforms: "cursor" });
		const firstIgnore = readFileSync(ignorePath, "utf8");
		await applyProjectUpdate({ force: false, yes: true });
		expect(firstIgnore).toContain("# User cache\ncustom-cache/\n");
		expect(firstIgnore).toContain("tasks/*/e2e/");
		expect(readFileSync(ignorePath, "utf8")).toBe(firstIgnore);
		expect(readdirSync(directory)).toEqual(before);
		expect(existsSync(join(projectDir, ".cursor/skills"))).toBe(false);
	});

	it("updates only configured platforms and preserves edits on inactive hosts", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"codex,cursor",
			"--skill",
			"batch-grill-me",
		]);
		const config = join(projectDir, ".superharness/config.yaml");
		writeFileSync(
			config,
			readFileSync(config, "utf8").replace(/^ {2}- cursor\n/m, ""),
		);
		const inactive = join(
			projectDir,
			".cursor/skills/superharness-batch-grill-me/SKILL.md",
		);
		writeFileSync(inactive, "preserve inactive host edits");
		await applyProjectUpdate({ force: false, yes: true });
		expect(readFileSync(inactive, "utf8")).toBe("preserve inactive host edits");
		expect(
			readFileSync(
				join(projectDir, ".agents/skills/superharness-batch-grill-me/SKILL.md"),
				"utf8",
			),
		).toContain("name: superharness-batch-grill-me");
	});

	it("exports the v1 bridge and preserves user spec/config fields", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"codex",
			"--skill",
			"batch-grill-me",
		]);
		const specPath = join(projectDir, ".superharness", "spec", "MY_SPEC.md");
		const configPath = join(projectDir, ".superharness", "config.yaml");
		writeFileSync(specPath, "# user specification\n");
		writeFileSync(
			configPath,
			`${readFileSync(configPath, "utf-8")}custom:\n  keep: true\n`,
		);

		await applyProjectUpdate({ force: false, yes: false });

		expect(PROJECT_UPDATE_API_VERSION).toBe(1);
		expect(readFileSync(specPath, "utf-8")).toBe("# user specification\n");
		const config = readFileSync(configPath, "utf-8");
		expect(config).toContain("custom:");
		expect(config).toContain("schema_version: 3");
		expect(config).not.toMatch(/^qa:/m);
		expect(existsSync(join(projectDir, ".superharness", "workflow.md"))).toBe(
			false,
		);
	});

	it("leaves unfinished 2.x tasks unchanged when migration is declined", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"codex",
			"--skill",
			"batch-grill-me",
		]);
		const shDir = join(projectDir, ".superharness");
		const taskDir = join(shDir, "tasks", "active-task");
		mkdirSync(taskDir, { recursive: true });
		writeFileSync(
			join(taskDir, "task.json"),
			'{"phase":"implement","status":"in_progress"}\n',
		);
		writeFileSync(join(shDir, "workflow.md"), "# legacy workflow\n");
		confirmMock.mockResolvedValueOnce(false);

		await applyProjectUpdate({ force: false, yes: false });

		expect(
			existsSync(join(shDir, "migrations", "3.0", "migration-marker.json")),
		).toBe(false);
		expect(existsSync(join(shDir, "workflow.md"))).toBe(true);
		expect(
			logSpy.mock.calls
				.map(([message]) => String(message))
				.some((message) => message.includes("已取消更新")),
		).toBe(true);
	});

	it("cleans only prefixed removed 2.x skills when platforms are not selected", async () => {
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"codex",
			"--skill",
			"batch-grill-me",
		]);
		const legacySkillDirs = [join(projectDir, ".qoder", "skills")];
		for (const skillsDir of legacySkillDirs) {
			for (const name of ["go", "to-prd"]) {
				const prefixedName = `superharness-${name}`;
				mkdirSync(join(skillsDir, prefixedName), { recursive: true });
				writeFileSync(
					join(skillsDir, prefixedName, "SKILL.md"),
					`---\nname: ${prefixedName}\n---\nlegacy\n`,
				);
			}
			for (const name of ["fix", "go", "qa", "my-own-skill"]) {
				mkdirSync(join(skillsDir, name), { recursive: true });
				writeFileSync(
					join(skillsDir, name, "SKILL.md"),
					`---\nname: ${name}\n---\nkeep\n`,
				);
			}
		}

		await applyProjectUpdate({ force: false, yes: false });
		await applyProjectUpdate({ force: false, yes: false });

		for (const skillsDir of legacySkillDirs) {
			for (const name of ["go", "to-prd"]) {
				expect(existsSync(join(skillsDir, `superharness-${name}`))).toBe(false);
			}
			for (const name of ["fix", "go", "qa", "my-own-skill"]) {
				expect(
					readFileSync(join(skillsDir, name, "SKILL.md"), "utf-8"),
				).toContain("keep");
			}
		}
	});
});
