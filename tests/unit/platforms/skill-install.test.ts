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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installSkills } from "../../../src/platforms/skill-install.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-skill-install-"));
	tempDirs.push(dir);
	return dir;
}

// 构造一个最小 packageRoot fixture：两个 skill，互相有 superharness: 交叉引用
function makeFixturePackageRoot(): string {
	const root = makeTempDir();
	const goDir = join(root, "skills", "implement", "go");
	const qaDir = join(root, "skills", "quality", "qa");
	mkdirSync(goDir, { recursive: true });
	mkdirSync(qaDir, { recursive: true });
	writeFileSync(
		join(goDir, "SKILL.md"),
		[
			"---",
			"name: go",
			'description: "Main entry. Run /superharness:qa when needed."',
			"---",
			"",
			"Invoke `superharness:qa` skill, or `/superharness:qa` directly.",
		].join("\n"),
	);
	writeFileSync(
		join(qaDir, "SKILL.md"),
		[
			"---",
			"name: qa",
			'description: "QA wrapper."',
			"---",
			"",
			"Run QA.",
		].join("\n"),
	);
	// skill 目录内的附属 md 也要被重写
	mkdirSync(join(goDir, "reference"), { recursive: true });
	writeFileSync(
		join(goDir, "reference", "extra.md"),
		"See superharness:qa for details.",
	);
	return root;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("installSkills namespace-dir (claude-code)", () => {
	it("copies skills under their own name without rewriting content", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), "commands", "superharness");
		const count = installSkills({
			style: "namespace-dir",
			destDir,
			packageRoot,
		});
		expect(count).toBe(2);
		const content = readFileSync(join(destDir, "go", "SKILL.md"), "utf-8");
		expect(content).toContain("name: go");
		expect(content).toContain("/superharness:qa");
		expect(content).not.toContain("superharness-qa");
	});

	it("removes stale files from a previous install", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), "commands", "superharness");
		installSkills({ style: "namespace-dir", destDir, packageRoot });
		const stale = join(destDir, "go", "stale.md");
		writeFileSync(stale, "outdated");
		installSkills({ style: "namespace-dir", destDir, packageRoot });
		expect(existsSync(stale)).toBe(false);
	});

	it("removes orphan skill dirs no longer shipped by the package", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), "commands", "superharness");
		installSkills({ style: "namespace-dir", destDir, packageRoot });
		// 伪造一个包里已不存在的旧 skill 目录，重装后应随之消失
		const orphanDir = join(destDir, "removed-skill");
		mkdirSync(orphanDir, { recursive: true });
		writeFileSync(join(orphanDir, "SKILL.md"), "removed from the package");
		installSkills({ style: "namespace-dir", destDir, packageRoot });
		expect(existsSync(orphanDir)).toBe(false);
	});

	it("preserves an existing install when skill discovery fails", () => {
		const packageRoot = makeTempDir();
		const draftDir = join(packageRoot, "skills", "in-progress", "draft-skill");
		mkdirSync(draftDir, { recursive: true });
		writeFileSync(join(draftDir, "SKILL.md"), "---\nname: draft-skill\n---\n");

		const destDir = join(makeTempDir(), "commands", "superharness");
		const existing = join(destDir, "existing", "SKILL.md");
		mkdirSync(join(destDir, "existing"), { recursive: true });
		writeFileSync(existing, "keep me");

		expect(() =>
			installSkills({ style: "namespace-dir", destDir, packageRoot }),
		).toThrow("no installable skills found");
		expect(readFileSync(existing, "utf-8")).toBe("keep me");
	});
});

describe("installSkills prefixed-dir (codex/qoder)", () => {
	it("prefixes dir name, frontmatter name, and rewrites cross references", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), ".agents", "skills");
		const count = installSkills({
			style: "prefixed-dir",
			destDir,
			packageRoot,
		});
		expect(count).toBe(2);
		const content = readFileSync(
			join(destDir, "superharness-go", "SKILL.md"),
			"utf-8",
		);
		expect(content).toContain("name: superharness-go");
		// /superharness:qa 与 superharness:qa 都要变成 superharness-qa（斜杠去掉）
		expect(content).not.toContain("superharness:qa");
		expect(content).not.toContain("/superharness-qa");
		expect(content).toContain("superharness-qa");
	});

	it("rewrites auxiliary md files inside the skill dir", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), ".agents", "skills");
		installSkills({ style: "prefixed-dir", destDir, packageRoot });
		const extra = readFileSync(
			join(destDir, "superharness-go", "reference", "extra.md"),
			"utf-8",
		);
		expect(extra).toContain("superharness-qa");
		expect(extra).not.toContain("superharness:qa");
	});

	it("does not wipe unrelated entries in destDir", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), ".agents", "skills");
		// .agents/skills 是共享目录，用户自有 skill 必须原样保留
		const userDir = join(destDir, "my-own-skill");
		mkdirSync(userDir, { recursive: true });
		writeFileSync(join(userDir, "SKILL.md"), "user-authored skill");
		installSkills({ style: "prefixed-dir", destDir, packageRoot });
		expect(existsSync(join(userDir, "SKILL.md"))).toBe(true);
	});
});

describe("installSkills flat-prefix (cursor)", () => {
	it("flattens SKILL.md to prefixed file with rewritten refs", () => {
		const packageRoot = makeFixturePackageRoot();
		const destDir = join(makeTempDir(), ".cursor", "commands");
		const count = installSkills({ style: "flat-prefix", destDir, packageRoot });
		expect(count).toBe(2);
		const content = readFileSync(join(destDir, "superharness-go.md"), "utf-8");
		expect(content).toContain("name: superharness-go");
		expect(content).toContain("superharness-qa");
		expect(content).not.toContain("superharness:qa");
	});

	it("copies auxiliary skill files beside a flattened command", () => {
		const packageRoot = makeFixturePackageRoot();
		const sourceScripts = join(
			packageRoot,
			"skills",
			"implement",
			"go",
			"scripts",
		);
		mkdirSync(sourceScripts, { recursive: true });
		writeFileSync(
			join(sourceScripts, "configure.mjs"),
			'console.log("configure");\n',
		);
		const destDir = join(makeTempDir(), ".cursor", "commands");

		installSkills({ style: "flat-prefix", destDir, packageRoot });

		expect(
			readFileSync(
				join(destDir, "superharness-go", "scripts", "configure.mjs"),
				"utf-8",
			),
		).toBe('console.log("configure");\n');
	});
});

describe("installSkills platform variants", () => {
	// 在 fixture 上追加 go skill 的 qoder 变体
	function makeVariantPackageRoot(): string {
		const root = makeFixturePackageRoot();
		writeFileSync(
			join(root, "skills", "implement", "go", "SKILL.qoder.md"),
			[
				"---",
				"name: go",
				'description: "Qoder variant entry."',
				"---",
				"",
				"Qoder variant body. Run `superharness:qa` inline.",
			].join("\n"),
		);
		return root;
	}

	it("substitutes the platform variant as SKILL.md for the matching platform", () => {
		const packageRoot = makeVariantPackageRoot();
		const destDir = join(makeTempDir(), ".qoder", "skills");
		installSkills({
			style: "prefixed-dir",
			destDir,
			packageRoot,
			platform: "qoder",
		});
		const content = readFileSync(
			join(destDir, "superharness-go", "SKILL.md"),
			"utf-8",
		);
		expect(content).toContain("Qoder variant body");
		expect(content).toContain("name: superharness-go");
		expect(content).toContain("superharness-qa");
		expect(content).not.toContain("superharness:qa");
	});

	it("keeps the canonical SKILL.md on platforms without a matching variant", () => {
		const packageRoot = makeVariantPackageRoot();
		const destDir = join(makeTempDir(), ".agents", "skills");
		installSkills({
			style: "prefixed-dir",
			destDir,
			packageRoot,
			platform: "codex",
		});
		const content = readFileSync(
			join(destDir, "superharness-go", "SKILL.md"),
			"utf-8",
		);
		expect(content).not.toContain("Qoder variant body");
		expect(content).toContain("name: superharness-go");
	});

	it("never leaks variant files into installed output", () => {
		const packageRoot = makeVariantPackageRoot();
		const qoderDest = join(makeTempDir(), ".qoder", "skills");
		installSkills({
			style: "prefixed-dir",
			destDir: qoderDest,
			packageRoot,
			platform: "qoder",
		});
		expect(
			existsSync(join(qoderDest, "superharness-go", "SKILL.qoder.md")),
		).toBe(false);

		const claudeDest = join(makeTempDir(), "commands", "superharness");
		installSkills({
			style: "namespace-dir",
			destDir: claudeDest,
			packageRoot,
			platform: "claude-code",
		});
		expect(existsSync(join(claudeDest, "go", "SKILL.qoder.md"))).toBe(false);
		expect(
			readFileSync(join(claudeDest, "go", "SKILL.md"), "utf-8"),
		).not.toContain("Qoder variant body");
	});

	it("strips variant files even when no platform is supplied", () => {
		const packageRoot = makeVariantPackageRoot();
		const destDir = join(makeTempDir(), ".agents", "skills");
		installSkills({ style: "prefixed-dir", destDir, packageRoot });
		expect(existsSync(join(destDir, "superharness-go", "SKILL.qoder.md"))).toBe(
			false,
		);
	});

	it("selects the variant for flat-prefix installs of the matching platform", () => {
		const packageRoot = makeVariantPackageRoot();
		const destDir = join(makeTempDir(), ".cursor", "commands");
		installSkills({
			style: "flat-prefix",
			destDir,
			packageRoot,
			platform: "cursor",
		});
		const content = readFileSync(join(destDir, "superharness-go.md"), "utf-8");
		expect(content).not.toContain("Qoder variant body");
		expect(existsSync(join(destDir, "superharness-go.qoder.md"))).toBe(false);
	});
});

describe("prefixed-dir orphan cleanup", () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "sh-skill-orphan-"));
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	function makePackageRoot(skillNames: string[]): string {
		const root = join(dir, "pkg");
		for (const name of skillNames) {
			mkdirSync(join(root, "skills", "quality", name), { recursive: true });
			writeFileSync(
				join(root, "skills", "quality", name, "SKILL.md"),
				`---\nname: ${name}\ndescription: d\n---\nbody\n`,
			);
		}
		return root;
	}

	it("removes orphan superharness-prefixed dirs not in current skill list", () => {
		const packageRoot = makePackageRoot(["alive"]);
		const destDir = join(dir, "dest");
		// 包里已不存在的旧托管 skill
		mkdirSync(join(destDir, "superharness-dead"), { recursive: true });
		writeFileSync(join(destDir, "superharness-dead", "SKILL.md"), "old");

		installSkills({ style: "prefixed-dir", destDir, packageRoot });

		expect(existsSync(join(destDir, "superharness-dead"))).toBe(false);
		expect(existsSync(join(destDir, "superharness-alive", "SKILL.md"))).toBe(
			true,
		);
	});

	it("keeps user dirs without the superharness prefix", () => {
		const packageRoot = makePackageRoot(["alive"]);
		const destDir = join(dir, "dest");
		mkdirSync(join(destDir, "my-own-skill"), { recursive: true });
		writeFileSync(join(destDir, "my-own-skill", "SKILL.md"), "mine");

		installSkills({ style: "prefixed-dir", destDir, packageRoot });

		expect(
			readFileSync(join(destDir, "my-own-skill", "SKILL.md"), "utf-8"),
		).toBe("mine");
	});

	it("keeps prefixed flat files (only dirs are cleaned)", () => {
		const packageRoot = makePackageRoot(["alive"]);
		const destDir = join(dir, "dest");
		mkdirSync(destDir, { recursive: true });
		writeFileSync(join(destDir, "superharness-note.md"), "keep");

		installSkills({ style: "prefixed-dir", destDir, packageRoot });

		expect(existsSync(join(destDir, "superharness-note.md"))).toBe(true);
	});
});
