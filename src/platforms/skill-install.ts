import {
	cpSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	type SkillDescriptor,
	cleanupOrphanPrefixedDirs,
	discoverSkills,
} from "../utils/fs.js";
import { rewriteSkillRefs } from "../utils/skill-refs.js";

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
}

const PREFIX = "superharness";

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
function rewriteMdFilesInDir(dir: string): void {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			rewriteMdFilesInDir(full);
		} else if (entry.endsWith(".md")) {
			writeFileSync(full, rewriteSkillRefs(readFileSync(full, "utf-8")));
		}
	}
}

function installOne(skill: SkillDescriptor, opts: InstallSkillsOptions): void {
	const { name: skillName, sourceDir: srcDir } = skill;
	if (opts.style === "flat-prefix") {
		const content = rewriteFrontmatterName(
			rewriteSkillRefs(
				readFileSync(resolveSkillSource(srcDir, opts.platform), "utf-8"),
			),
			skillName,
		);
		mkdirSync(opts.destDir, { recursive: true });
		writeFileSync(join(opts.destDir, `${PREFIX}-${skillName}.md`), content);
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
			rewriteMdFilesInDir(supportDir);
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
	applySkillVariant(targetDir, opts.platform);

	if (opts.style === "prefixed-dir") {
		rewriteMdFilesInDir(targetDir);
		const skillMd = join(targetDir, "SKILL.md");
		writeFileSync(
			skillMd,
			rewriteFrontmatterName(readFileSync(skillMd, "utf-8"), skillName),
		);
	}
}

// 按指定样式安装包内全部 skill，返回安装数量
export function installSkills(opts: InstallSkillsOptions): number {
	const skills = discoverSkills(opts.packageRoot);
	const skillNames = skills.map((skill) => skill.name);

	// namespace-dir 整体托管目录，清空重建保证孤儿目录消失
	if (opts.style === "namespace-dir") {
		rmSync(opts.destDir, { recursive: true, force: true });
		mkdirSync(opts.destDir, { recursive: true });
	}

	// prefixed-dir 无整目录重建，安装前按前缀清理包里已删除 skill 的孤儿目录
	if (opts.style === "prefixed-dir") {
		cleanupOrphanPrefixedDirs(opts.destDir, PREFIX, skillNames);
	}
	// 已知债：flat-prefix 无孤儿清理——若未来从包里删除 skill，cursor 端的
	// superharness-<name>.md 及支撑目录会残留，届时需补对应清理
	for (const skill of skills) {
		installOne(skill, opts);
	}
	return skills.length;
}
