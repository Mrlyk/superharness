import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

export const INSTALLABLE_CATEGORIES = [
	"core",
	"requirements",
	"implement",
	"quality",
	"delivery",
	"productivity",
];

const IN_PROGRESS_CATEGORY = "in-progress";
const KNOWN_CATEGORIES = INSTALLABLE_CATEGORIES;
const SKILL_PLATFORMS = new Set([
	"claude-code",

	"codex",
	"cursor",
	"qoder",
	"gemini",
	"copilot",
]);
const ACTIVATION_POLICIES = new Set([
	"runtime-auto",
	"agent-auto",
	"suggest-only",
	"explicit-only",
]);
const TASK_MATERIALIZATION = new Set(["required", "optional", "none"]);

function readFrontmatterName(skillMd) {
	const content = readFileSync(skillMd, "utf-8");
	const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	return frontmatter?.[1].match(/^name:\s*(.+?)\s*$/m)?.[1] ?? null;
}

function readFrontmatter(skillMd) {
	const content = readFileSync(skillMd, "utf-8");
	const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!frontmatter) return {};
	const parsed = parseYaml(frontmatter[1]);
	return parsed && typeof parsed === "object" && !Array.isArray(parsed)
		? parsed
		: {};
}

function isObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateStringArray(context, path, field, value, options = {}) {
	if (!Array.isArray(value) || (options.nonEmpty && value.length === 0)) {
		context.errors.push(
			`${path}: ${field} must be ${options.nonEmpty ? "a non-empty" : "an"} array`,
		);
		return [];
	}
	const values = [];
	const seen = new Set();
	for (const item of value) {
		if (typeof item !== "string" || item.trim() === "") {
			context.errors.push(
				`${path}: ${field} entries must be non-empty strings`,
			);
			continue;
		}
		if (seen.has(item)) {
			context.errors.push(
				`${path}: duplicate ${options.itemLabel ?? field} "${item}"`,
			);
			continue;
		}
		seen.add(item);
		values.push(item);
	}
	return values;
}

function validateActivationContract(context, skillMd) {
	const path = formatPath(context.projectRoot, skillMd);
	const content = readFileSync(skillMd, "utf-8");
	const frontmatter = readFrontmatter(skillMd);
	const frontmatterBlock = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
	const body = frontmatterBlock
		? content.slice(frontmatterBlock[0].length).trim()
		: content.trim();
	if (body === "") {
		context.errors.push(`${path}: body must not be empty`);
	}
	if (
		typeof frontmatter.description !== "string" ||
		frontmatter.description.trim() === ""
	) {
		context.errors.push(`${path}: description must be a non-empty string`);
	}

	const activation = frontmatter.activation;
	if (!isObject(activation)) {
		context.errors.push(`${path}: activation must be an object`);
	} else {
		if (!ACTIVATION_POLICIES.has(activation.policy)) {
			context.errors.push(
				`${path}: unsupported activation policy "${String(activation.policy)}"`,
			);
		}
		validateStringArray(
			context,
			path,
			"activation.reason_codes",
			activation.reason_codes,
			{ nonEmpty: true, itemLabel: "reason code" },
		);
	}

	validateStringArray(context, path, "side_effects", frontmatter.side_effects, {
		nonEmpty: true,
		itemLabel: "side effect",
	});

	const task = frontmatter.task;
	if (!isObject(task)) {
		context.errors.push(`${path}: task must be an object`);
	} else if (!TASK_MATERIALIZATION.has(task.materialize)) {
		context.errors.push(
			`${path}: unsupported task.materialize "${String(task.materialize)}"`,
		);
	}

	const requires = validateStringArray(
		context,
		path,
		"requires",
		frontmatter.requires,
		{ itemLabel: "requirement" },
	);
	for (const capability of requires) {
		context.requirements.push({ path, capability });
	}
}

function validateSkillPlatforms(context, skillMd) {
	const platforms = readFrontmatter(skillMd).platforms;
	if (platforms === undefined) return;
	const path = formatPath(context.projectRoot, skillMd);
	if (!Array.isArray(platforms) || platforms.length === 0) {
		context.errors.push(`${path}: platforms must be a non-empty array`);
		return;
	}
	const seen = new Set();
	for (const platform of platforms) {
		if (typeof platform !== "string" || !SKILL_PLATFORMS.has(platform)) {
			context.errors.push(
				`${path}: unsupported platform "${String(platform)}"`,
			);
			continue;
		}
		if (seen.has(platform)) {
			context.errors.push(`${path}: duplicate platform "${platform}"`);
			continue;
		}
		seen.add(platform);
	}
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
	validateSkillPlatforms(context, skillMd);
	if (category !== IN_PROGRESS_CATEGORY) {
		context.distributedNames.add(directoryName);
		validateActivationContract(context, skillMd);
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
		distributedNames: new Set(),
		requirements: [],
		projectRoot,
		skillsRoot,
	};
	for (const category of KNOWN_CATEGORIES) {
		validateCategory(context, category);
	}
	for (const requirement of context.requirements) {
		if (!context.distributedNames.has(requirement.capability)) {
			context.errors.push(
				`${requirement.path}: requires unknown capability "${requirement.capability}"`,
			);
		}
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
