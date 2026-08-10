import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installSkills } from "../../../src/platforms/skill-install.js";

const REPO_ROOT = join(__dirname, "..", "..", "..");

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-to-coder-install-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("installSkills to-coder assets", () => {
	it("namespace-dir 安装产物携带 to-coder 模板与脚本", () => {
		const destDir = makeTempDir();
		installSkills({
			style: "namespace-dir",
			destDir,
			packageRoot: REPO_ROOT,
		});
		const skillDir = join(destDir, "to-coder");
		expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
		expect(
			existsSync(join(skillDir, "templates", "report-template.html")),
		).toBe(true);
		expect(existsSync(join(skillDir, "scripts", "collect-metrics.mjs"))).toBe(
			true,
		);
		const frontmatter = readFileSync(join(skillDir, "SKILL.md"), "utf-8");
		expect(frontmatter).toContain("name: to-coder");
	});

	it("prefixed-dir 安装产物携带 to-coder 模板与脚本且 frontmatter 重写", () => {
		const destDir = makeTempDir();
		installSkills({
			style: "prefixed-dir",
			destDir,
			packageRoot: REPO_ROOT,
		});
		const skillDir = join(destDir, "superharness-to-coder");
		expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
		expect(
			existsSync(join(skillDir, "templates", "report-template.html")),
		).toBe(true);
		expect(existsSync(join(skillDir, "scripts", "collect-metrics.mjs"))).toBe(
			true,
		);
		const frontmatter = readFileSync(join(skillDir, "SKILL.md"), "utf-8");
		expect(frontmatter).toContain("name: superharness-to-coder");
	});
});
