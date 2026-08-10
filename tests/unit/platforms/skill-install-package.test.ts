// 对真实包 skills/ 目录做安装冒烟：任何 skill（含日后新增）在各平台样式下
// 都完成交叉引用与 frontmatter name 的平台适配改写，防止新增 skill 被遗漏
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { installSkills } from "../../../src/platforms/skill-install.js";
import { listSkillDirs } from "../../../src/utils/fs.js";
import { rewriteSkillRefs } from "../../../src/utils/skill-refs.js";

const packageRoot = process.cwd();
const tempDirs: string[] = [];

function makeDest(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-skill-install-"));
	tempDirs.push(dir);
	return dir;
}

// 递归收集目录下所有 .md 文件路径
function listMdFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			out.push(...listMdFiles(full));
		} else if (entry.endsWith(".md")) {
			out.push(full);
		}
	}
	return out;
}

function expectedInstalledSkill(
	content: string,
	name: string,
	style: "namespace-dir" | "prefixed-dir" | "flat-prefix",
): string {
	if (style === "namespace-dir") return content;
	return rewriteSkillRefs(content).replace(
		/^name:\s*.*$/m,
		`name: superharness-${name}`,
	);
}

afterAll(() => {
	for (const dir of tempDirs) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("installSkills against the real package skills/", () => {
	it("distributes the self-contained adversarial-review skill in every install style", () => {
		const canonical = readFileSync(
			join(packageRoot, "skills", "quality", "adversarial-review", "SKILL.md"),
			"utf-8",
		);
		for (const style of [
			"namespace-dir",
			"prefixed-dir",
			"flat-prefix",
		] as const) {
			const destDir = makeDest();
			installSkills({ style, destDir, packageRoot });
			const installedPath =
				style === "namespace-dir"
					? join(destDir, "adversarial-review", "SKILL.md")
					: style === "prefixed-dir"
						? join(destDir, "superharness-adversarial-review", "SKILL.md")
						: join(destDir, "superharness-adversarial-review.md");
			const installed = readFileSync(installedPath, "utf-8");

			expect(installed).toBe(
				expectedInstalledSkill(canonical, "adversarial-review", style),
			);
			expect(installed).toContain("review providers --host {host}");
			expect(installed).toContain("review run --task {task-id}");
			expect(installed).toContain("This skill is self-contained");
		}
	});

	it("keeps lightweight TDD and final-review contracts in every install style", () => {
		const canonicalTdd = readFileSync(
			join(
				packageRoot,
				"skills",
				"implement",
				"test-driven-development",
				"SKILL.md",
			),
			"utf-8",
		);
		const canonicalSdd = readFileSync(
			join(
				packageRoot,
				"skills",
				"implement",
				"subagent-driven-development",
				"SKILL.md",
			),
			"utf-8",
		);
		for (const style of [
			"namespace-dir",
			"prefixed-dir",
			"flat-prefix",
		] as const) {
			const destDir = makeDest();
			installSkills({ style, destDir, packageRoot });
			const tddPath =
				style === "namespace-dir"
					? join(destDir, "test-driven-development", "SKILL.md")
					: style === "prefixed-dir"
						? join(destDir, "superharness-test-driven-development", "SKILL.md")
						: join(destDir, "superharness-test-driven-development.md");
			const sddPath =
				style === "namespace-dir"
					? join(destDir, "subagent-driven-development", "SKILL.md")
					: style === "prefixed-dir"
						? join(
								destDir,
								"superharness-subagent-driven-development",
								"SKILL.md",
							)
						: join(destDir, "superharness-subagent-driven-development.md");
			const tdd = readFileSync(tddPath, "utf-8");
			const sdd = readFileSync(sddPath, "utf-8");

			expect(tdd).toBe(
				expectedInstalledSkill(canonicalTdd, "test-driven-development", style),
			);
			expect(sdd).toBe(
				expectedInstalledSkill(
					canonicalSdd,
					"subagent-driven-development",
					style,
				),
			);
			expect(tdd).toContain("One seam, one test, one minimal implementation");
			expect(sdd).toContain(
				"Execute an approved Full plan by dispatching implement subagents in one shared task worktree.",
			);
			expect(sdd).toContain("superharness task item {task-id} {n} start");
			expect(sdd).toContain(
				"Dispatch ready tasks in parallel in a single message",
			);
			expect(sdd).toContain(
				"dispatch the Spec axis and the Standards axis `check` agents",
			);
			expect(sdd).not.toContain("review-package");
		}
	});

	it("keeps the go entry point unaware of QA and E2E", () => {
		for (const style of [
			"namespace-dir",
			"prefixed-dir",
			"flat-prefix",
		] as const) {
			const destDir = makeDest();
			installSkills({ style, destDir, packageRoot });
			const goPath =
				style === "namespace-dir"
					? join(destDir, "go", "SKILL.md")
					: style === "prefixed-dir"
						? join(destDir, "superharness-go", "SKILL.md")
						: join(destDir, "superharness-go.md");
			const go = readFileSync(goPath, "utf-8");

			expect(go).not.toMatch(/\bqa\b|e2e/i);
		}
	});

	it("distributes exact persisted task and item path recovery for superharness-go", () => {
		for (const style of [
			"namespace-dir",
			"prefixed-dir",
			"flat-prefix",
		] as const) {
			const destDir = makeDest();
			installSkills({ style, destDir, packageRoot });
			const goPath =
				style === "namespace-dir"
					? join(destDir, "go", "SKILL.md")
					: style === "prefixed-dir"
						? join(destDir, "superharness-go", "SKILL.md")
						: join(destDir, "superharness-go.md");
			const go = readFileSync(goPath, "utf-8");

			expect(go).toContain("task `worktree_path`");
			expect(go).toContain("never recompute its layout");
			expect(go).not.toContain("current item's `worktree_path`");
		}
	});

	it("rewrites every skill for prefixed-dir platforms with no colon refs left", () => {
		const destDir = makeDest();
		const count = installSkills({
			style: "prefixed-dir",
			destDir,
			packageRoot,
		});
		const skillNames = listSkillDirs(packageRoot);
		expect(count).toBe(skillNames.length);

		for (const name of skillNames) {
			const skillMd = join(destDir, `superharness-${name}`, "SKILL.md");
			const content = readFileSync(skillMd, "utf-8");
			expect(content).toContain(`name: superharness-${name}`);
		}
		// 目录内所有 .md（含 references 等子目录）不得残留冒号形式的交叉引用
		for (const file of listMdFiles(destDir)) {
			expect(readFileSync(file, "utf-8")).not.toMatch(/superharness:[a-z]/);
		}
	});

	it("rewrites the go chain refs to prefixed form", () => {
		const destDir = makeDest();
		installSkills({ style: "prefixed-dir", destDir, packageRoot });

		const content = readFileSync(
			join(destDir, "superharness-go", "SKILL.md"),
			"utf-8",
		);
		for (const ref of [
			"superharness-batch-grill-me",
			"superharness-to-prd",
			"superharness-writing-plans",
		]) {
			expect(content).toContain(ref);
		}
	});

	it("keeps namespace-dir (claude-code) content untouched", () => {
		const destDir = makeDest();
		installSkills({ style: "namespace-dir", destDir, packageRoot });

		const content = readFileSync(join(destDir, "go", "SKILL.md"), "utf-8");
		expect(content).toContain("name: go");
		expect(content).toContain("superharness:to-prd");
	});

	it("installs every skill as a prefixed flat file for flat-prefix platforms", () => {
		const destDir = makeDest();
		installSkills({ style: "flat-prefix", destDir, packageRoot });

		for (const name of listSkillDirs(packageRoot)) {
			const content = readFileSync(
				join(destDir, `superharness-${name}.md`),
				"utf-8",
			);
			expect(content).toContain(`name: superharness-${name}`);
			expect(content).not.toMatch(/superharness:[a-z]/);
		}
	});
});
