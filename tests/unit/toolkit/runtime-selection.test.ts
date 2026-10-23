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
import { afterEach, expect, it } from "vitest";
import { installSelection } from "../../../src/toolkit/install.js";
import { readManifest } from "../../../src/toolkit/state.js";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "sh-runtime-selection-"));
	roots.push(root);
	const options = {
		packageRoot: join(root, "package"),
		projectDir: join(root, "project"),
		userDir: join(root, "user"),
		stateDir: join(root, "state"),
		scope: "project" as const,
		platforms: ["codex"] as const,
	};
	for (const name of ["batch-grill-me", "writing-plans"]) {
		const dir = join(options.packageRoot, "skills/requirements", name);
		mkdirSync(dir, { recursive: true });
		writeFileSync(
			join(dir, "SKILL.md"),
			`---\nname: ${name}\ndescription: ${name}\nactivation:\n  policy: agent-auto\nrequires: []\n---\nOriginal skill.\n`,
		);
	}
	writeFileSync(
		join(options.packageRoot, "package.json"),
		'{"version":"3.2.0"}',
	);
	mkdirSync(join(options.projectDir, ".superharness"), { recursive: true });
	writeFileSync(
		join(options.projectDir, ".superharness/config.yaml"),
		"runtime:\n  schema_version: 3\n",
	);
	return options;
}
it("adds selected Runtime skills in their existing layout without changing invocation policy", () => {
	const options = fixture();
	installSelection({ ...options, skills: ["batch-grill-me"] });
	const directory = join(options.projectDir, ".agents/skills");
	expect(readdirSync(directory)).toEqual(["superharness-batch-grill-me"]);
	const skill = readFileSync(
		join(directory, "superharness-batch-grill-me/SKILL.md"),
		"utf8",
	);
	expect(skill).toContain("policy: agent-auto");
	expect(skill).not.toContain("disable-model-invocation");
	expect(existsSync(join(options.projectDir, ".codex/skills"))).toBe(false);
	installSelection({ ...options, skills: ["writing-plans"] });
	expect(readdirSync(directory)).toHaveLength(2);
});
it("discovers legacy Runtime skills and updates only installed skills when a new dependency appears", () => {
	const options = fixture();
	const directory = join(
		options.projectDir,
		".agents/skills/superharness-batch-grill-me",
	);
	mkdirSync(directory, { recursive: true });
	writeFileSync(
		join(directory, "SKILL.md"),
		"---\nname: superharness-batch-grill-me\n---\nOld skill.\n",
	);
	expect(readManifest(options).skills.map((skill) => skill.name)).toEqual([
		"batch-grill-me",
	]);
	const source = join(
		options.packageRoot,
		"skills/requirements/batch-grill-me/SKILL.md",
	);
	writeFileSync(
		source,
		readFileSync(source, "utf8").replace(
			"requires: []",
			"requires: [writing-plans]",
		),
	);
	installSelection({
		...options,
		skills: ["batch-grill-me"],
		updateOnly: true,
	});
	expect(readFileSync(join(directory, "SKILL.md"), "utf8")).toContain(
		"Original skill.",
	);
	expect(readdirSync(join(directory, ".."))).toEqual([
		"superharness-batch-grill-me",
	]);
	expect(readManifest(options).skills.map((skill) => skill.name)).toEqual([
		"batch-grill-me",
	]);
});

it("refuses to adopt an untracked collision while creating a new Runtime", () => {
	const options = fixture();
	rmSync(join(options.projectDir, ".superharness/config.yaml"));
	const path = join(
		options.projectDir,
		".agents/skills/superharness-batch-grill-me",
	);
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, "SKILL.md"), "User-authored content");
	expect(() =>
		installSelection({ ...options, runtime: true, skills: ["batch-grill-me"] }),
	).toThrow();
	expect(readFileSync(join(path, "SKILL.md"), "utf8")).toBe(
		"User-authored content",
	);
});

it.each([
	[
		"qoder",
		".qoder/skills/superharness-batch-grill-me/SKILL.md",
		".agents/skills/superharness-batch-grill-me/SKILL.md",
	],
	[
		"codex",
		".codex/skills/superharness-batch-grill-me/SKILL.md",
		".agents/skills/superharness-batch-grill-me/SKILL.md",
	],
	[
		"cursor",
		".cursor/commands/superharness-batch-grill-me.md",
		".cursor/skills/superharness-batch-grill-me/SKILL.md",
	],
] as const)(
	"refreshes the legacy %s layout without installing other capabilities",
	(platform, source, target) => {
		const options = fixture();
		const path = join(options.projectDir, source);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(
			path,
			"---\nname: superharness-batch-grill-me\n---\nOld content.",
		);
		expect(readManifest(options).skills.map((skill) => skill.name)).toEqual([
			"batch-grill-me",
		]);
		installSelection({
			...options,
			platforms: [platform],
			skills: ["batch-grill-me"],
			updateOnly: true,
		});
		expect(readFileSync(join(options.projectDir, target), "utf8")).toContain(
			"Original skill.",
		);
		expect(existsSync(path)).toBe(false);
		expect(readManifest(options).skills.map((skill) => skill.name)).toEqual([
			"batch-grill-me",
		]);
	},
);

it("replaces the selected Runtime set on reset and protects modified managed skills", () => {
	const options = fixture();
	installSelection({ ...options, skills: ["batch-grill-me", "writing-plans"] });
	installSelection({ ...options, skills: ["batch-grill-me"], replace: true });
	expect(readdirSync(join(options.projectDir, ".agents/skills"))).toEqual([
		"superharness-batch-grill-me",
	]);
	const path = join(
		options.projectDir,
		".agents/skills/superharness-batch-grill-me/SKILL.md",
	);
	writeFileSync(path, "Modified by user");
	expect(() =>
		installSelection({ ...options, skills: ["writing-plans"], replace: true }),
	).toThrow();
	expect(readFileSync(path, "utf8")).toBe("Modified by user");
});

it("removes deselected managed platforms during a force reset", () => {
	const options = fixture();
	installSelection({
		...options,
		platforms: ["codex", "cursor"],
		skills: ["batch-grill-me"],
	});
	installSelection({
		...options,
		platforms: ["codex"],
		skills: ["batch-grill-me"],
		replace: true,
	});
	expect(readManifest(options).skills.map((skill) => skill.platform)).toEqual([
		"codex",
	]);
	expect(
		existsSync(
			join(options.projectDir, ".cursor/skills/superharness-batch-grill-me"),
		),
	).toBe(false);
});
