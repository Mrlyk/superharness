import {
	cpSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
	type SkillDescriptor,
	cleanupOrphanFlatSkills,
	cleanupOrphanPrefixedDirs,
	discoverSkills,
	skillTargetsPlatform,
} from "../utils/fs.js";
import { rewriteSkillRefs } from "../utils/skill-refs.js";
import { applySharedSkillVariant } from "./shared-skill-variant.js";

// 三种安装样式：
// - namespace-dir: claude-code，目录命名空间天然防重名，内容原样
// - prefixed-dir:  codex / qoder，目录名与 frontmatter name 加前缀
// - flat-prefix:   cursor，平铺为单文件加前缀
export type SkillInstallStyle =
	| "namespace-dir"
	| "prefixed-dir"
	| "flat-prefix";

export interface InstallSkillsOptions {
	style: SkillInstallStyle;
	destDir: string;
	packageRoot: string;
	/** 平台标识（如 qoder）。skill 目录存在 SKILL.<platform>.md 变体时顶替 SKILL.md。 */
	platform?: string;
	enabled?: boolean;
	shared?: boolean;
}

const PREFIX = "superharness";

// publish/2.0.0～2.3.0 曾分发、3.x 已移除的 skill。清单保留 canonical ID，
// 删除时统一拼接托管前缀，避免误删共享目录中同名的用户 skill。
const LEGACY_V2_REMOVED_SKILLS = [
	"design-with-wiki",
	"executing-plans",
	"finishing-a-development-branch",
	"fix",
	"go",
	"grill-me",
	"grill-with-wiki",
	"reopen-task",
	"subagent-driven-development",
	"to-prd",
	"using-git-worktrees",
	"verification-before-completion",
] as const;

export function cleanupLegacyV2RemovedSkills(destDir: string): number {
	let removed = 0;
	for (const skillName of LEGACY_V2_REMOVED_SKILLS) {
		const skillDir = join(destDir, `${PREFIX}-${skillName}`);
		try {
			if (
				!statSync(skillDir).isDirectory() ||
				!statSync(join(skillDir, "SKILL.md")).isFile()
			) {
				continue;
			}
		} catch {
			continue;
		}
		rmSync(skillDir, { recursive: true, force: true });
		removed++;
	}
	return removed;
}

// SKILL.<platform>.md 平台变体文件，只在匹配平台顶替 SKILL.md，任何平台产物都不保留
const VARIANT_FILE_PATTERN = /^SKILL\.[^.]+\.md$/;

/** 匹配平台存在变体时返回变体源文件路径，否则返回 canonical SKILL.md。 */
function resolveSkillSource(srcDir: string, platform?: string): string {
	if (platform) {
		const variant = join(srcDir, `SKILL.${platform}.md`);
		if (readdirSync(srcDir).includes(`SKILL.${platform}.md`)) return variant;
	}
	return join(srcDir, "SKILL.md");
}

/** 目录式安装产物内：用变体内容顶替 SKILL.md 后剔除全部变体文件。 */
function applySkillVariant(targetDir: string, platform?: string): void {
	const variants = readdirSync(targetDir).filter((entry) =>
		VARIANT_FILE_PATTERN.test(entry),
	);
	if (platform && variants.includes(`SKILL.${platform}.md`)) {
		writeFileSync(
			join(targetDir, "SKILL.md"),
			readFileSync(join(targetDir, `SKILL.${platform}.md`), "utf-8"),
		);
	}
	for (const variant of variants) {
		rmSync(join(targetDir, variant), { force: true });
	}
}

// frontmatter 的 name 字段与目录/文件名保持一致（只替换第一个 name: 行）
function rewriteFrontmatterName(content: string, skillName: string): string {
	return content.replace(/^name:\s*.*$/m, `name: ${PREFIX}-${skillName}`);
}

// 递归重写目录内所有 .md 文件的交叉引用
function rewriteMdFilesInDir(dir: string, siblingNames: string[] = []): void {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			rewriteMdFilesInDir(full, siblingNames);
		} else if (entry.endsWith(".md")) {
			let content = rewriteSkillRefs(readFileSync(full, "utf-8"));
			for (const name of siblingNames) {
				content = content.replaceAll(`../${name}/`, `../${PREFIX}-${name}/`);
			}
			writeFileSync(full, content);
		}
	}
}

// A flat entry sits one level above its support files; keep its resource links usable.
function rewriteFlatResourceLinks(content: string, skillName: string): string {
	return content.replace(
		/\]\(((?:references|scripts|templates|assets)\/[^)\s]+)\)/g,
		`](${PREFIX}-${skillName}/$1)`,
	);
}

export function installOne(
	skill: SkillDescriptor,
	opts: InstallSkillsOptions,
): void {
	const { name: skillName, sourceDir: srcDir } = skill;
	const siblingNames: string[] = [];
	if (opts.style === "flat-prefix") {
		let sourceContent = readFileSync(
			resolveSkillSource(srcDir, opts.platform),
			"utf-8",
		);
		for (const name of siblingNames) {
			sourceContent = sourceContent
				.replaceAll(`../${name}/SKILL.md`, `${PREFIX}-${name}.md`)
				.replaceAll(`../${name}/`, `${PREFIX}-${name}/`);
		}
		const content = rewriteFrontmatterName(
			rewriteSkillRefs(sourceContent),
			skillName,
		);
		mkdirSync(opts.destDir, { recursive: true });
		writeFileSync(
			join(opts.destDir, `${PREFIX}-${skillName}.md`),
			rewriteFlatResourceLinks(content, skillName),
		);
		const supportDir = join(opts.destDir, `${PREFIX}-${skillName}`);
		rmSync(supportDir, { recursive: true, force: true });
		const supportEntries = readdirSync(srcDir).filter(
			(entry) => entry !== "SKILL.md" && !VARIANT_FILE_PATTERN.test(entry),
		);
		if (supportEntries.length > 0) {
			mkdirSync(supportDir, { recursive: true });
			for (const entry of supportEntries) {
				cpSync(join(srcDir, entry), join(supportDir, entry), {
					recursive: true,
				});
			}
			rewriteMdFilesInDir(supportDir, siblingNames);
		}
		return;
	}

	const dirName =
		opts.style === "prefixed-dir" ? `${PREFIX}-${skillName}` : skillName;
	const targetDir = join(opts.destDir, dirName);
	// skill 子目录整体由我们托管，拷贝前先清空重建，保证包里已删除的文件
	// 在用户项目里也随之消失（namespace-dir 的全量清理已在 installSkills 开头处理）
	if (opts.style !== "namespace-dir") {
		rmSync(targetDir, { recursive: true, force: true });
	}
	mkdirSync(opts.destDir, { recursive: true });
	cpSync(srcDir, targetDir, { recursive: true });
	if (opts.shared) applySharedSkillVariant(targetDir);
	else applySkillVariant(targetDir, opts.platform);

	if (opts.style === "prefixed-dir") {
		rewriteMdFilesInDir(targetDir, siblingNames);
		const skillMd = join(targetDir, "SKILL.md");
		writeFileSync(
			skillMd,
			rewriteFrontmatterName(readFileSync(skillMd, "utf-8"), skillName),
		);
	}
}

// 按指定样式安装包内全部 skill，返回安装数量
export function installSkills(opts: InstallSkillsOptions): number {
	if (opts.enabled === false) return 0;
	const skills = discoverSkills(opts.packageRoot);
	const targetSkills = skills.filter((skill) =>
		skillTargetsPlatform(skill, opts.platform),
	);
	const skillNames = targetSkills.map((skill) => skill.name);

	// namespace-dir 整体托管目录，清空重建保证孤儿目录消失
	if (opts.style === "namespace-dir") {
		rmSync(opts.destDir, { recursive: true, force: true });
		mkdirSync(opts.destDir, { recursive: true });
	}

	// prefixed-dir 无整目录重建，安装前按前缀清理包里已删除 skill 的孤儿目录
	if (opts.style === "prefixed-dir") {
		cleanupOrphanPrefixedDirs(opts.destDir, PREFIX, skillNames);
	}
	if (opts.style === "flat-prefix") {
		cleanupOrphanFlatSkills(opts.destDir, PREFIX, skillNames);
	}
	for (const skill of targetSkills) {
		installOne(skill, opts);
	}
	return targetSkills.length;
}
