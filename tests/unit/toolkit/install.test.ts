import { execFileSync, spawnSync } from "node:child_process";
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
import { afterEach, describe, expect, it } from "vitest";
import {
	installSelection,
	removeSelection,
} from "../../../src/toolkit/install.js";

const roots: string[] = [];
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "sh-toolkit-"));
	roots.push(root);
	const packageRoot = join(root, "package");
	for (const name of ["fixture-search", "to-coder"]) {
		const dir = join(packageRoot, "skills", "requirements", name);
		mkdirSync(dir, { recursive: true });
		writeFileSync(
			join(dir, "SKILL.md"),
			`---\nname: ${name}\ndescription: ${name}\nrequires: []\n---\nRun this capability.\n`,
		);
	}
	writeFileSync(join(packageRoot, "package.json"), '{"version":"3.2.0"}');
	return {
		packageRoot,
		projectDir: join(root, "project"),
		userDir: join(root, "user"),
		stateDir: join(root, "state"),
		platforms: ["codex"] as const,
		scope: "project" as const,
	};
}
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

describe("standalone skill installation", () => {
	it("ignores all task E2E artifacts while preserving task records and custom rules", () => {
		const options = fixture();
		const shDir = join(options.projectDir, ".superharness");
		mkdirSync(shDir, { recursive: true });
		const ignorePath = join(shDir, ".gitignore");
		writeFileSync(ignorePath, "# User rule\ncustom-cache/");
		execFileSync("git", ["init", options.projectDir]);
		installSelection({ ...options, skills: ["fixture-search"] });
		const first = readFileSync(ignorePath, "utf8");
		installSelection({ ...options, skills: ["fixture-search"] });
		expect(readFileSync(ignorePath, "utf8")).toBe(first);
		expect(first).toContain("# User rule\ncustom-cache/\n");
		const ignored = [
			".superharness/tasks/first/e2e/playwright/tests/search.spec.mjs",
			".superharness/tasks/second/e2e/evals/run/test-report.html",
			".superharness/tasks/second/e2e/mock/fixture.json",
			".superharness/workspace/repo/repo/README.md",
			".superharness/custom-cache/data.json",
		];
		const git = (paths: string[]) =>
			spawnSync(
				"git",
				[
					"-C",
					options.projectDir,
					"-c",
					"core.excludesFile=/dev/null",
					"check-ignore",
					"--",
					...paths,
				],
				{ encoding: "utf8" },
			);
		expect(git(ignored).stdout.trim().split("\n")).toEqual(ignored);
		expect(
			git([
				".superharness/tasks/first/plan.md",
				".superharness/tasks/first/task.json",
				".superharness/workspace/domain/workspace-map.md",
			]).status,
		).toBe(1);
	});
	it("passes CLI options after a separator through the installed browser helper", () => {
		const options = fixture();
		mkdirSync(join(options.packageRoot, "dist"));
		writeFileSync(
			join(options.packageRoot, "dist/index.js"),
			"console.log(JSON.stringify(process.argv.slice(2)))",
		);
		installSelection({
			...options,
			skills: ["fixture-search"],
			e2eRuntime: join(options.stateDir, "tools/e2e"),
		});
		const args = JSON.parse(
			execFileSync(
				"sh",
				[join(options.stateDir, "bin/playwright-cli"), "--version"],
				{ encoding: "utf8" },
			),
		);
		expect(args).toEqual(["e2e", "cli", "--", "--version"]);
	});
	it("installs all compatible capabilities per host while rejecting explicit unsupported choices", () => {
		const options = fixture();
		const source = join(
			options.packageRoot,
			"skills",
			"requirements",
			"to-coder",
			"SKILL.md",
		);
		writeFileSync(
			source,
			readFileSync(source, "utf-8").replace(
				"requires: []",
				"requires: []\nplatforms: [codex]",
			),
		);
		const platforms = ["codex", "cursor"] as const;
		const result = installSelection({ ...options, platforms, skills: ["*"] });
		expect(
			result.skills.map(({ name, platform }) => `${platform}/${name}`).sort(),
		).toEqual([
			"codex/fixture-search",
			"codex/to-coder",
			"cursor/fixture-search",
		]);
		expect(() =>
			installSelection({ ...options, platforms, skills: ["to-coder"] }),
		).toThrow("不支持 cursor");
		removeSelection({
			...options,
			platforms: ["cursor"],
			skills: ["fixture-search"],
		});
		expect(
			existsSync(
				join(
					options.projectDir,
					".agents",
					"skills",
					"superharness-to-coder",
					"SKILL.md",
				),
			),
		).toBe(true);
	});
	it("adds selected capabilities without init or replacing another capability", () => {
		const options = fixture();
		const ownDir = join(options.projectDir, ".agents", "skills", "my-skill");
		mkdirSync(ownDir, { recursive: true });
		writeFileSync(join(ownDir, "SKILL.md"), "user content");
		installSelection({ ...options, skills: ["fixture-search"] });
		installSelection({ ...options, skills: ["to-coder"] });
		const target = join(options.projectDir, ".agents", "skills");
		expect(
			readFileSync(
				join(target, "superharness-fixture-search", "SKILL.md"),
				"utf-8",
			),
		).toContain("name: superharness-fixture-search");
		expect(existsSync(join(target, "superharness-to-coder", "SKILL.md"))).toBe(
			true,
		);
		expect(readFileSync(join(ownDir, "SKILL.md"), "utf-8")).toBe(
			"user content",
		);
		expect(
			existsSync(join(options.projectDir, ".superharness", "config.yaml")),
		).toBe(false);
		expect(existsSync(join(options.projectDir, ".superharness", "tasks"))).toBe(
			false,
		);
		expect(existsSync(join(options.projectDir, ".codex", "agents"))).toBe(
			false,
		);
	});
	it("installs globally and removes only the selected owned skill", () => {
		const options = { ...fixture(), scope: "global" as const };
		installSelection({ ...options, skills: ["fixture-search", "to-coder"] });
		removeSelection({ ...options, skills: ["fixture-search"] });
		const target = join(options.userDir, ".agents", "skills");
		expect(existsSync(join(target, "superharness-fixture-search"))).toBe(false);
		expect(existsSync(join(target, "superharness-to-coder", "SKILL.md"))).toBe(
			true,
		);
		expect(existsSync(options.projectDir)).toBe(false);
	});
	it.each(["untracked", "modified"])(
		"overwrites %s global skills and installs new selections on every selected host",
		(state) => {
			const options = {
				...fixture(),
				scope: "global" as const,
				platforms: ["codex", "claude-code", "cursor", "qoder"] as const,
			};
			const source = join(
				options.packageRoot,
				"skills/requirements/to-coder/SKILL.md",
			);
			writeFileSync(
				source,
				readFileSync(source, "utf8").replace(
					"requires: []",
					"requires: [fixture-search]",
				),
			);
			if (state === "modified")
				installSelection({ ...options, skills: ["fixture-search"] });
			const directories = [".agents", ".claude", ".cursor"].map((host) =>
				join(options.userDir, host, "skills"),
			);
			for (const directory of directories) {
				const existing = join(directory, "superharness-fixture-search");
				mkdirSync(existing, { recursive: true });
				if (existsSync(join(existing, "SKILL.md")))
					readFileSync(join(existing, "SKILL.md"));
				writeFileSync(join(existing, "SKILL.md"), "old content");
				writeFileSync(join(existing, "obsolete.txt"), "old file");
				mkdirSync(join(directory, "superharness-unselected"));
				writeFileSync(
					join(directory, "superharness-unselected/SKILL.md"),
					"keep me",
				);
			}
			installSelection({ ...options, skills: ["fixture-search", "to-coder"] });
			for (const directory of directories) {
				expect(
					readFileSync(
						join(directory, "superharness-fixture-search/SKILL.md"),
						"utf8",
					),
				).toContain("Run this capability.");
				expect(
					existsSync(
						join(directory, "superharness-fixture-search/obsolete.txt"),
					),
				).toBe(false);
				expect(
					existsSync(join(directory, "superharness-to-coder/SKILL.md")),
				).toBe(true);
				expect(
					readFileSync(
						join(directory, "superharness-unselected/SKILL.md"),
						"utf8",
					),
				).toBe("keep me");
			}
			installSelection({ ...options, skills: ["fixture-search", "to-coder"] });
			removeSelection({ ...options, skills: ["fixture-search", "to-coder"] });
			for (const directory of directories) {
				expect(existsSync(join(directory, "superharness-fixture-search"))).toBe(
					false,
				);
				expect(existsSync(join(directory, "superharness-to-coder"))).toBe(
					false,
				);
				expect(
					readFileSync(
						join(directory, "superharness-unselected/SKILL.md"),
						"utf8",
					),
				).toBe("keep me");
			}
		},
	);
	it("preserves a dependency until its last explicitly installed consumer is removed", () => {
		const options = fixture();
		const doc = join(
			options.packageRoot,
			"skills",
			"requirements",
			"to-coder",
			"SKILL.md",
		);
		writeFileSync(
			doc,
			readFileSync(doc, "utf-8").replace(
				"requires: []",
				"requires: [fixture-search]",
			),
		);
		installSelection({ ...options, skills: ["to-coder"] });
		installSelection({ ...options, skills: ["fixture-search"] });
		removeSelection({ ...options, skills: ["to-coder"] });
		const target = join(options.projectDir, ".agents", "skills");
		expect(
			existsSync(join(target, "superharness-fixture-search", "SKILL.md")),
		).toBe(true);
		removeSelection({ ...options, skills: ["fixture-search"] });
		expect(existsSync(join(target, "superharness-fixture-search"))).toBe(false);
	});
	it("refuses updates and removal of edited assets without touching other skills", () => {
		const options = fixture();
		installSelection({ ...options, skills: ["fixture-search"] });
		const path = join(
			options.projectDir,
			".agents",
			"skills",
			"superharness-fixture-search",
			"SKILL.md",
		);
		writeFileSync(path, "my edits");
		expect(() =>
			installSelection({ ...options, skills: ["to-coder", "fixture-search"] }),
		).toThrow("已保留");
		expect(() =>
			removeSelection({ ...options, skills: ["fixture-search"] }),
		).toThrow("已保留");
		expect(readFileSync(path, "utf-8")).toBe("my edits");
		expect(
			existsSync(
				join(options.projectDir, ".agents", "skills", "superharness-to-coder"),
			),
		).toBe(false);
	});
	it("updates skills with Python bytecode caches but still rejects source edits", () => {
		const options = fixture();
		const scripts = join(
			options.packageRoot,
			"skills/requirements/fixture-search/scripts",
		);
		mkdirSync(scripts);
		writeFileSync(join(scripts, "helper.py"), "original source");
		installSelection({ ...options, skills: ["fixture-search"] });
		const target = join(
			options.projectDir,
			".agents/skills/superharness-fixture-search/scripts",
		);
		mkdirSync(join(target, "__pycache__"));
		writeFileSync(
			join(target, "__pycache__/helper.cpython-313.pyc"),
			"generated bytecode",
		);
		writeFileSync(
			join(target, "__pycache__/模块.cpython-313.pyc"),
			"generated",
		);
		writeFileSync(join(target, "__pycache__/helper.pypy310.pyc"), "generated");
		writeFileSync(join(scripts, "helper.py"), "updated source");
		installSelection({
			...options,
			skills: ["fixture-search"],
			updateOnly: true,
		});
		expect(readFileSync(join(target, "helper.py"), "utf8")).toBe(
			"updated source",
		);
		mkdirSync(join(target, "__pycache__"));
		writeFileSync(
			join(target, "__pycache__/helper.cpython-313.pyc"),
			"new bytecode",
		);
		writeFileSync(join(target, "helper.py"), "user edits");
		expect(() =>
			installSelection({
				...options,
				skills: ["fixture-search"],
				updateOnly: true,
			}),
		).toThrow("已保留");
		expect(readFileSync(join(target, "helper.py"), "utf8")).toBe("user edits");
	});
	it("preserves custom hooks without adding collection hooks", () => {
		const options = fixture();
		const configPath = join(options.projectDir, ".codex", "hooks.json");
		mkdirSync(join(options.projectDir, ".codex"), { recursive: true });
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					Stop: [{ hooks: [{ type: "command", command: "my-check" }] }],
				},
			}),
		);
		installSelection({ ...options, skills: ["fixture-search"] });
		const config = JSON.parse(readFileSync(configPath, "utf-8"));
		expect(config.hooks.SessionStart[0].hooks[0].command).toContain(
			"context --platform codex",
		);
		expect(
			config.hooks.Stop.flatMap(
				(entry: { hooks: { command: string }[] }) => entry.hooks,
			).map((entry: { command: string }) => entry.command),
		).toEqual(["my-check"]);
		const skill = readFileSync(
			join(
				options.projectDir,
				".agents",
				"skills",
				"superharness-fixture-search",
				"SKILL.md",
			),
			"utf-8",
		);
		expect(skill).not.toContain("observe skill");
		expect(
			existsSync(
				join(options.projectDir, ".superharness", "using-superharness.md"),
			),
		).toBe(false);
		removeSelection({ ...options, skills: ["fixture-search"] });
		expect(readFileSync(configPath, "utf-8")).toContain("my-check");
		expect(readFileSync(configPath, "utf-8")).not.toContain("observe hook");
	});
	it("keeps the existing release when another selected platform variant cannot render", () => {
		const options = fixture();
		installSelection({ ...options, skills: ["fixture-search"] });
		const target = join(
			options.projectDir,
			".agents",
			"skills",
			"superharness-fixture-search",
			"SKILL.md",
		);
		const before = readFileSync(target, "utf-8");
		const source = join(
			options.packageRoot,
			"skills",
			"requirements",
			"fixture-search",
			"SKILL.md",
		);
		writeFileSync(source, `${readFileSync(source, "utf-8")}\nNew version\n`);
		writeFileSync(
			join(
				options.packageRoot,
				"skills",
				"requirements",
				"to-coder",
				"SKILL.codex.md",
			),
			"invalid variant without frontmatter",
		);
		expect(() =>
			installSelection({ ...options, skills: ["fixture-search", "to-coder"] }),
		).toThrow("元数据");
		expect(readFileSync(target, "utf-8")).toBe(before);
		expect(
			existsSync(
				join(options.projectDir, ".agents", "skills", "superharness-to-coder"),
			),
		).toBe(false);
	});
});
