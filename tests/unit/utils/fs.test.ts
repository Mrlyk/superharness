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
	cleanupOrphanFlatSkills,
	copyHookScripts,
	discoverSkills,
	ensureRuntimeGitignore,
	getPackageRoot,
} from "../../../src/utils/fs.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-fs-"));
	tempDirs.push(dir);
	return dir;
}

interface SkillFixture {
	category: string;
	directoryName: string;
	frontmatterName?: string;
}

function writeSkill(packageRoot: string, fixture: SkillFixture): void {
	const { category, directoryName } = fixture;
	const frontmatterName = fixture.frontmatterName ?? directoryName;
	const skillDir = join(packageRoot, "skills", category, directoryName);
	mkdirSync(skillDir, { recursive: true });
	writeFileSync(
		join(skillDir, "SKILL.md"),
		`---\nname: ${frontmatterName}\ndescription: test skill\n---\n`,
	);
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("fs utilities", () => {
	it("getPackageRoot returns a valid path", () => {
		const root = getPackageRoot();
		expect(root).toBeTruthy();
		expect(typeof root).toBe("string");
	});

	it("copyHookScripts copies qoder-user-prompt-submit only via extraHooks", () => {
		const packageRoot = makeTempDir();
		const distHooksDir = join(packageRoot, "dist", "hooks");
		mkdirSync(distHooksDir, { recursive: true });
		for (const hookFile of [
			"session-start.js",
			"pre-tool-use.js",
			"subagent-stop.js",
			"user-prompt-submit.js",
			"qoder-user-prompt-submit.js",
		]) {
			writeFileSync(join(distHooksDir, hookFile), "// built hook");
		}

		const defaultDest = join(makeTempDir(), "hooks");
		expect(copyHookScripts(packageRoot, defaultDest)).toBe(2);
		expect(existsSync(join(defaultDest, "qoder-user-prompt-submit.js"))).toBe(
			false,
		);

		const qoderDest = join(makeTempDir(), "hooks");
		const copied = copyHookScripts(packageRoot, qoderDest, {
			extraHooks: ["qoder-user-prompt-submit.js"],
		});
		expect(copied).toBe(3);
		expect(existsSync(join(qoderDest, "qoder-user-prompt-submit.js"))).toBe(
			true,
		);
	});

	it("discovers registered skill categories and ignores in-progress", () => {
		const packageRoot = makeTempDir();
		writeSkill(packageRoot, { category: "quality", directoryName: "qa" });
		writeSkill(packageRoot, {
			category: "core",
			directoryName: "using-superharness",
		});
		writeSkill(packageRoot, {
			category: "in-progress",
			directoryName: "draft-skill",
		});

		expect(discoverSkills(packageRoot)).toEqual([
			{
				category: "quality",
				name: "qa",
				sourceDir: join(packageRoot, "skills", "quality", "qa"),
			},
			{
				category: "core",
				name: "using-superharness",
				sourceDir: join(packageRoot, "skills", "core", "using-superharness"),
			},
		]);
	});

	it("rejects duplicate skill names across registered categories", () => {
		const packageRoot = makeTempDir();
		writeSkill(packageRoot, { category: "core", directoryName: "shared" });
		writeSkill(packageRoot, { category: "quality", directoryName: "shared" });

		expect(() => discoverSkills(packageRoot)).toThrow(
			'duplicate skill name "shared"',
		);
	});

	it("rejects a frontmatter name that differs from the directory", () => {
		const packageRoot = makeTempDir();
		writeSkill(packageRoot, {
			category: "core",
			directoryName: "using-superharness",
			frontmatterName: "wrong-name",
		});

		expect(() => discoverSkills(packageRoot)).toThrow(
			'frontmatter name "wrong-name" does not match directory "using-superharness"',
		);
	});

	it("rejects an empty installable skill set", () => {
		const packageRoot = makeTempDir();
		writeSkill(packageRoot, {
			category: "in-progress",
			directoryName: "draft-skill",
		});

		expect(() => discoverSkills(packageRoot)).toThrow(
			"no installable skills found",
		);
	});

	it("cleans orphaned flat skill commands and their managed support directories", () => {
		const destDir = makeTempDir();
		writeFileSync(join(destDir, "superharness-removed.md"), "removed");
		mkdirSync(join(destDir, "superharness-removed", "scripts"), {
			recursive: true,
		});
		writeFileSync(
			join(destDir, "superharness-removed", "scripts", "setup.mjs"),
			"removed",
		);
		writeFileSync(join(destDir, "superharness-alive.md"), "alive");
		mkdirSync(join(destDir, "superharness-alive", "scripts"), {
			recursive: true,
		});

		cleanupOrphanFlatSkills(destDir, "superharness", ["alive"]);

		expect(existsSync(join(destDir, "superharness-removed.md"))).toBe(false);
		expect(existsSync(join(destDir, "superharness-removed"))).toBe(false);
		expect(existsSync(join(destDir, "superharness-alive.md"))).toBe(true);
		expect(existsSync(join(destDir, "superharness-alive"))).toBe(true);
	});
});

describe("ensureRuntimeGitignore", () => {
	const RUNTIME_ENTRIES = [
		"/trace.jsonl",
		"trace.archive/",
		"learn-state.json",
		"learn-summarizer.lock/",
		"telemetry/",
		"/tmp-wiki/",
		"/tmp-design/",
	];

	it("creates .gitignore with workspace and runtime entries when missing", () => {
		const shDir = makeTempDir();

		expect(ensureRuntimeGitignore(shDir)).toBe(true);

		const content = readFileSync(join(shDir, ".gitignore"), "utf-8");
		expect(content).toContain("workspace/");
		for (const entry of RUNTIME_ENTRIES) {
			expect(content).toContain(entry);
		}
		expect(content.endsWith("\n")).toBe(true);
	});

	it("appends only missing entries and keeps existing content", () => {
		const shDir = makeTempDir();
		writeFileSync(
			join(shDir, ".gitignore"),
			"# custom comment\nworkspace/\n/trace.jsonl\n",
		);

		expect(ensureRuntimeGitignore(shDir)).toBe(true);

		const lines = readFileSync(join(shDir, ".gitignore"), "utf-8").split("\n");
		expect(lines[0]).toBe("# custom comment");
		expect(lines.filter((l) => l === "/trace.jsonl")).toHaveLength(1);
		expect(lines).toContain("trace.archive/");
		expect(lines).toContain("learn-state.json");
		expect(lines).toContain("learn-summarizer.lock/");
		expect(lines).toContain("telemetry/");
		expect(lines).toContain("/tmp-wiki/");
		expect(lines).toContain("/tmp-design/");
	});

	it("migrates legacy unanchored entries to anchored entries in place", () => {
		const shDir = makeTempDir();
		writeFileSync(
			join(shDir, ".gitignore"),
			"workspace/\ntrace.jsonl\ntrace.archive/\nlearn-state.json\nlearn-summarizer.lock/\ntmp-wiki/\n",
		);

		expect(ensureRuntimeGitignore(shDir)).toBe(true);

		const lines = readFileSync(join(shDir, ".gitignore"), "utf-8").split("\n");
		expect(lines).toContain("/trace.jsonl");
		expect(lines).not.toContain("trace.jsonl");
		expect(lines[5]).toBe("/tmp-wiki/");
		expect(lines).not.toContain("tmp-wiki/");
	});

	it("does not rewrite when all entries are present", () => {
		const shDir = makeTempDir();
		ensureRuntimeGitignore(shDir);
		const before = readFileSync(join(shDir, ".gitignore"), "utf-8");

		expect(ensureRuntimeGitignore(shDir)).toBe(false);
		expect(readFileSync(join(shDir, ".gitignore"), "utf-8")).toBe(before);
	});

	it("appends on a new line when existing file lacks trailing newline", () => {
		const shDir = makeTempDir();
		writeFileSync(join(shDir, ".gitignore"), "workspace/");

		ensureRuntimeGitignore(shDir);

		const lines = readFileSync(join(shDir, ".gitignore"), "utf-8").split("\n");
		expect(lines[0]).toBe("workspace/repo/");
		expect(lines).toContain("/trace.jsonl");
	});

	it("ignores task-local qa runtime artifacts while keeping verification and trace trackable", () => {
		const shDir = makeTempDir();
		ensureRuntimeGitignore(shDir);
		const content = readFileSync(join(shDir, ".gitignore"), "utf-8");
		expect(content).toContain("tasks/*/evals/");
		expect(content).toContain("tasks/*/qa-results-*.json");
		expect(content).toContain("tasks/*/e2e-app.pid");
		expect(content).not.toContain("tasks/*/verification.md");
		expect(content).not.toContain("tasks/*/trace.jsonl");
	});
});
