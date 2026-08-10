import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const INSTALLABLE_CATEGORIES = [
	"core",
	"requirements",
	"implement",
	"quality",
	"delivery",
	"productivity",
];

const IN_PROGRESS_CATEGORY = "in-progress";
const KNOWN_CATEGORIES = [...INSTALLABLE_CATEGORIES, IN_PROGRESS_CATEGORY];

function readFrontmatterName(skillMd) {
	const content = readFileSync(skillMd, "utf-8");
	const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	return frontmatter?.[1].match(/^name:\s*(.+?)\s*$/m)?.[1] ?? null;
}

function formatPath(projectRoot, path) {
	return relative(projectRoot, path).split("\\").join("/");
}

function validateSkillDirectory(context, category, directoryName) {
	const previousCategory = context.names.get(directoryName);
	if (previousCategory) {
		context.errors.push(
			`duplicate skill directory "${directoryName}" in "${previousCategory}" and "${category}"`,
		);
	} else {
		context.names.set(directoryName, category);
	}

	const skillDir = join(context.skillsRoot, category, directoryName);
	const skillMd = join(skillDir, "SKILL.md");
	if (!existsSync(skillMd)) {
		if (category !== IN_PROGRESS_CATEGORY) {
			context.errors.push(
				`${formatPath(context.projectRoot, skillDir)} is missing SKILL.md`,
			);
		}
		return;
	}

	const frontmatterName = readFrontmatterName(skillMd);
	if (!frontmatterName) {
		context.errors.push(
			`${formatPath(context.projectRoot, skillMd)} is missing frontmatter name`,
		);
		return;
	}
	if (frontmatterName !== directoryName) {
		context.errors.push(
			`frontmatter name "${frontmatterName}" does not match directory "${directoryName}"`,
		);
	}

	validateSkillVariants(context, skillDir, directoryName);
}

// SKILL.<platform>.md 平台变体在安装时顶替 SKILL.md，name 同样必须与目录一致
const VARIANT_FILE_PATTERN = /^SKILL\.[^.]+\.md$/;

function validateSkillVariants(context, skillDir, directoryName) {
	for (const entry of readdirSync(skillDir).sort()) {
		if (!VARIANT_FILE_PATTERN.test(entry)) continue;
		const variantPath = join(skillDir, entry);
		const variantName = readFrontmatterName(variantPath);
		if (!variantName) {
			context.errors.push(
				`${formatPath(context.projectRoot, variantPath)} is missing frontmatter name`,
			);
			continue;
		}
		if (variantName !== directoryName) {
			context.errors.push(
				`${formatPath(context.projectRoot, variantPath)} frontmatter name "${variantName}" does not match directory "${directoryName}"`,
			);
		}
	}
}

function validateCategory(context, category) {
	const categoryDir = join(context.skillsRoot, category);
	if (!existsSync(categoryDir)) {
		context.errors.push(`missing skill category "${category}"`);
		return;
	}
	if (!existsSync(join(categoryDir, "README.md"))) {
		context.errors.push(`skills/${category} is missing README.md`);
	}

	for (const entry of readdirSync(categoryDir).sort()) {
		const path = join(categoryDir, entry);
		if (statSync(path).isDirectory()) {
			validateSkillDirectory(context, category, entry);
		} else if (entry !== "README.md" && !entry.startsWith(".")) {
			context.errors.push(`unexpected file: skills/${category}/${entry}`);
		}
	}
}

export function checkSkills(projectRoot) {
	const skillsRoot = join(projectRoot, "skills");
	const errors = [];
	if (!existsSync(skillsRoot)) return ["missing skills directory"];

	for (const entry of readdirSync(skillsRoot).sort()) {
		const path = join(skillsRoot, entry);
		if (!statSync(path).isDirectory()) continue;
		if (!KNOWN_CATEGORIES.includes(entry)) {
			errors.push(`unknown skill category "${entry}"`);
		}
	}

	const context = {
		errors,
		names: new Map(),
		projectRoot,
		skillsRoot,
	};
	for (const category of KNOWN_CATEGORIES) {
		validateCategory(context, category);
	}
	return errors;
}

function main() {
	const projectRoot = process.argv[2] ?? process.cwd();
	const errors = checkSkills(projectRoot);
	if (errors.length > 0) {
		for (const error of errors) {
			process.stderr.write(`[check:skills] ${error}\n`);
		}
		process.exitCode = 1;
		return;
	}
	process.stdout.write("skill structure check passed\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	main();
}
