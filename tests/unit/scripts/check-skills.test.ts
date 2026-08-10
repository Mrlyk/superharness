import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkSkills } from "../../../scripts/check-skills.mjs";

const categories = [
	"core",
	"requirements",
	"implement",
	"quality",
	"delivery",
	"productivity",
	"in-progress",
];
const tempDirs: string[] = [];
const scriptPath = join(process.cwd(), "scripts", "check-skills.mjs");

interface SkillFixture {
	category: string;
	directoryName: string;
	frontmatterName?: string;
	withSkillMd?: boolean;
}

function makeFixture(): string {
	const root = mkdtempSync(join(tmpdir(), "sh-check-skills-"));
	tempDirs.push(root);
	for (const category of categories) {
		const categoryDir = join(root, "skills", category);
		mkdirSync(categoryDir, { recursive: true });
		writeFileSync(join(categoryDir, "README.md"), `# ${category}\n`);
	}
	return root;
}

function writeSkill(root: string, fixture: SkillFixture): void {
	const skillDir = join(
		root,
		"skills",
		fixture.category,
		fixture.directoryName,
	);
	mkdirSync(skillDir, { recursive: true });
	if (fixture.withSkillMd === false) return;
	const frontmatterName = fixture.frontmatterName ?? fixture.directoryName;
	writeFileSync(
		join(skillDir, "SKILL.md"),
		`---\nname: ${frontmatterName}\ndescription: fixture\n---\n`,
	);
}

function runCheck(root: string) {
	return spawnSync(process.execPath, [scriptPath, root], {
		encoding: "utf-8",
	});
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("check-skills", () => {
	it("accepts registered categories and an incomplete in-progress skill", () => {
		const root = makeFixture();
		writeSkill(root, { category: "core", directoryName: "using-superharness" });
		writeSkill(root, {
			category: "in-progress",
			directoryName: "draft-skill",
			withSkillMd: false,
		});

		expect(checkSkills(root)).toEqual([]);
	});

	it("rejects an unknown category", () => {
		const root = makeFixture();
		writeSkill(root, { category: "core", directoryName: "using-superharness" });
		mkdirSync(join(root, "skills", "experimental"), { recursive: true });

		expect(checkSkills(root)).toContain(
			'unknown skill category "experimental"',
		);
	});

	it("rejects duplicate directory names across distributed and in-progress skills", () => {
		const root = makeFixture();
		writeSkill(root, { category: "quality", directoryName: "shared" });
		writeSkill(root, {
			category: "in-progress",
			directoryName: "shared",
			withSkillMd: false,
		});

		expect(checkSkills(root)).toContain(
			'duplicate skill directory "shared" in "quality" and "in-progress"',
		);
	});

	it("requires SKILL.md in a distributed category", () => {
		const root = makeFixture();
		writeSkill(root, {
			category: "implement",
			directoryName: "unfinished",
			withSkillMd: false,
		});

		expect(checkSkills(root)).toContain(
			"skills/implement/unfinished is missing SKILL.md",
		);
	});

	it("rejects a frontmatter name that differs from the directory", () => {
		const root = makeFixture();
		writeSkill(root, {
			category: "delivery",
			directoryName: "to-tester",
			frontmatterName: "wrong-name",
		});

		expect(checkSkills(root)).toContain(
			'frontmatter name "wrong-name" does not match directory "to-tester"',
		);
	});

	it("accepts a platform variant whose frontmatter name matches the directory", () => {
		const root = makeFixture();
		writeSkill(root, {
			category: "quality",
			directoryName: "adversarial-review",
		});
		writeFileSync(
			join(root, "skills", "quality", "adversarial-review", "SKILL.qoder.md"),
			"---\nname: adversarial-review\ndescription: qoder variant\n---\nbody\n",
		);

		expect(checkSkills(root)).toEqual([]);
	});

	it("rejects a platform variant whose frontmatter name differs from the directory", () => {
		const root = makeFixture();
		writeSkill(root, {
			category: "quality",
			directoryName: "adversarial-review",
		});
		writeFileSync(
			join(root, "skills", "quality", "adversarial-review", "SKILL.qoder.md"),
			"---\nname: wrong-name\ndescription: qoder variant\n---\nbody\n",
		);

		expect(checkSkills(root)).toContain(
			'skills/quality/adversarial-review/SKILL.qoder.md frontmatter name "wrong-name" does not match directory "adversarial-review"',
		);
	});

	it("rejects a platform variant without a frontmatter name", () => {
		const root = makeFixture();
		writeSkill(root, {
			category: "quality",
			directoryName: "adversarial-review",
		});
		writeFileSync(
			join(root, "skills", "quality", "adversarial-review", "SKILL.qoder.md"),
			"no frontmatter\n",
		);

		expect(checkSkills(root)).toContain(
			"skills/quality/adversarial-review/SKILL.qoder.md is missing frontmatter name",
		);
	});

	it("preserves the CLI success and failure contract", () => {
		const validRoot = makeFixture();
		writeSkill(validRoot, {
			category: "core",
			directoryName: "using-superharness",
		});
		const validResult = runCheck(validRoot);
		expect(validResult.status).toBe(0);
		expect(validResult.stdout).toContain("skill structure check passed");

		const invalidRoot = makeFixture();
		mkdirSync(join(invalidRoot, "skills", "experimental"), {
			recursive: true,
		});
		const invalidResult = runCheck(invalidRoot);
		expect(invalidResult.status).toBe(1);
		expect(invalidResult.stderr).toContain(
			'unknown skill category "experimental"',
		);
	});

	it("configures simple-git-hooks to run only check:skills before commit", () => {
		const pkg = JSON.parse(
			readFileSync(join(process.cwd(), "package.json"), "utf-8"),
		) as {
			scripts: Record<string, string>;
			devDependencies: Record<string, string>;
			"simple-git-hooks"?: Record<string, string>;
		};

		expect(pkg.scripts["check:skills"]).toBe("node scripts/check-skills.mjs");
		expect(pkg.scripts.prepare).toBe("simple-git-hooks");
		expect(pkg.devDependencies["simple-git-hooks"]).toBeTruthy();
		expect(pkg["simple-git-hooks"]).toEqual({
			"pre-commit": "npm run check:skills",
		});
	});
});
