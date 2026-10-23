import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { logWarn } from "./log.js";

export function getPackageRoot(): string {
	const currentFile = fileURLToPath(import.meta.url);
	// dist/index.js 或 dist/utils/fs.js → 包根目录
	// 向上遍历直到找到 package.json
	let dir = dirname(currentFile);
	for (let i = 0; i < 5; i++) {
		if (existsSync(join(dir, "package.json"))) return dir;
		dir = resolve(dir, "..");
	}
	return resolve(dirname(currentFile), "../..");
}

// .superharness/.gitignore 必含条目：workspace 本机缓存、learn 学习记录/状态、tmp-wiki 与 tmp-design。
// 临时缓存均为 per-developer 本地文件，提交会造成 worktree 合并冲突与队员间互相污染。
// workspace/<domain>/ 下的知识文档与 .manifest.json 随项目提交；只有 repo/ 克隆与
// 记录本机绝对路径的 workspace-repo-local.md 不入库。
const RUNTIME_GITIGNORE_HEADER =
	"# Runtime state (per-developer, not committed)";
const RUNTIME_GITIGNORE_ENTRIES = [
	"workspace/repo/",
	"workspace/*/workspace-repo-local.md",
	"/trace.jsonl",
	"trace.archive/",
	"learn-state.json",
	"learn-summarizer.lock/",
	"telemetry/",
	"/state/",
	"/tmp-wiki/",
	"/tmp-design/",
	"tasks/*/e2e/",
	"tasks/*/evals/",
	"tasks/*/qa-results-*.json",
	"tasks/*/e2e-app.pid",
	"tasks/*/e2e-app.log",
];

// 旧版本写入过不带锚点的条目，会连带忽略 tasks/<task-id>/trace.jsonl 这类
// 需要提交的任务证据文件；升级时原位替换为仅匹配 .superharness 根的锚定条目。
const LEGACY_ENTRY_MIGRATIONS: ReadonlyMap<string, string> = new Map([
	["trace.jsonl", "/trace.jsonl"],
	["tmp-wiki/", "/tmp-wiki/"],
	["workspace/", "workspace/repo/"],
]);

/** 合并运行时忽略规则，供 Runtime 与独立安装事务共用。 */
export function runtimeGitignoreContent(content: string | null): string {
	if (content === null)
		return `${[RUNTIME_GITIGNORE_HEADER, ...RUNTIME_GITIGNORE_ENTRIES].join("\n")}\n`;
	const lines = content.split("\n").map((line) => {
		const replacement = LEGACY_ENTRY_MIGRATIONS.get(line.trim());
		return replacement ?? line;
	});
	const present = new Set(lines.map((line) => line.trim()));
	const missing = RUNTIME_GITIGNORE_ENTRIES.filter(
		(entry) => !present.has(entry),
	);
	const base = lines.join("\n");
	if (missing.length === 0) return base;
	const joiner = base === "" || base.endsWith("\n") ? "" : "\n";
	return `${base}${joiner}${missing.join("\n")}\n`;
}

/** 确保 .superharness/.gitignore 覆盖全部运行时条目；返回是否发生写入。 */
export function ensureRuntimeGitignore(shDir: string): boolean {
	const gitignorePath = join(shDir, ".gitignore");
	const original = existsSync(gitignorePath)
		? readFileSync(gitignorePath, "utf-8")
		: null;
	const content = runtimeGitignoreContent(original);
	if (content === original) return false;
	writeFileSync(gitignorePath, content);
	return true;
}

export const INSTALLABLE_SKILL_CATEGORIES = [
	"core",
	"requirements",
	"implement",
	"quality",
	"delivery",
	"productivity",
] as const;

export type SkillCategory = (typeof INSTALLABLE_SKILL_CATEGORIES)[number];

export const SKILL_PLATFORMS = [
	"claude-code",

	"codex",
	"cursor",
	"qoder",
	"gemini",
	"copilot",
] as const;

export type SkillPlatform = (typeof SKILL_PLATFORMS)[number];

export interface SkillDescriptor {
	category: SkillCategory;
	name: string;
	sourceDir: string;
	platforms?: SkillPlatform[];
}

function readSkillFrontmatter(skillMd: string): Record<string, unknown> {
	const content = readFileSync(skillMd, "utf-8");
	const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!frontmatter) return {};
	const parsed = parseYaml(frontmatter[1]);
	return parsed && typeof parsed === "object" && !Array.isArray(parsed)
		? parsed
		: {};
}

function readSkillName(skillMd: string): string {
	const name = readSkillFrontmatter(skillMd).name;
	if (!name) {
		throw new Error(`skill is missing frontmatter name: ${skillMd}`);
	}
	return String(name);
}

function readSkillPlatforms(skillMd: string): SkillPlatform[] | undefined {
	const platforms = readSkillFrontmatter(skillMd).platforms;
	if (platforms === undefined) return undefined;
	if (!Array.isArray(platforms) || platforms.length === 0) {
		throw new Error(
			`invalid platforms metadata in ${skillMd}: platforms must be a non-empty array`,
		);
	}
	const supported = new Set<string>(SKILL_PLATFORMS);
	const seen = new Set<string>();
	for (const platform of platforms) {
		if (typeof platform !== "string" || !supported.has(platform)) {
			throw new Error(
				`invalid platforms metadata in ${skillMd}: unsupported platform "${String(platform)}"`,
			);
		}
		if (seen.has(platform)) {
			throw new Error(
				`invalid platforms metadata in ${skillMd}: duplicate platform "${platform}"`,
			);
		}
		seen.add(platform);
	}
	return platforms as SkillPlatform[];
}

/** 未声明 platforms 的既有 Skill 保持全平台可安装。 */
export function skillTargetsPlatform(
	skill: SkillDescriptor,
	platform?: string,
): boolean {
	return (
		!platform ||
		!skill.platforms ||
		skill.platforms.includes(platform as SkillPlatform)
	);
}

export function discoverSkills(packageRoot: string): SkillDescriptor[] {
	const skillsDir = join(packageRoot, "skills");
	const descriptors: SkillDescriptor[] = [];
	const names = new Set<string>();

	for (const category of INSTALLABLE_SKILL_CATEGORIES) {
		const categoryDir = join(skillsDir, category);
		if (!existsSync(categoryDir)) continue;
		for (const name of readdirSync(categoryDir).sort()) {
			const sourceDir = join(categoryDir, name);
			if (!statSync(sourceDir).isDirectory()) continue;
			const skillMd = join(sourceDir, "SKILL.md");
			if (!existsSync(skillMd)) {
				throw new Error(`skill directory is missing SKILL.md: ${sourceDir}`);
			}
			const frontmatterName = readSkillName(skillMd);
			const platforms = readSkillPlatforms(skillMd);
			if (frontmatterName !== name) {
				throw new Error(
					`frontmatter name "${frontmatterName}" does not match directory "${name}"`,
				);
			}
			if (names.has(name)) {
				throw new Error(`duplicate skill name "${name}"`);
			}
			names.add(name);
			descriptors.push({
				category,
				name,
				sourceDir,
				...(platforms && { platforms }),
			});
		}
	}

	if (descriptors.length === 0) {
		throw new Error("no installable skills found");
	}
	return descriptors.sort((a, b) => a.name.localeCompare(b.name));
}

export function findSkill(
	packageRoot: string,
	skillName: string,
): SkillDescriptor | undefined {
	return discoverSkills(packageRoot).find((skill) => skill.name === skillName);
}

export function listSkillDirs(packageRoot: string): string[] {
	return discoverSkills(packageRoot).map((skill) => skill.name);
}

/**
 * 清理扁平化 skill 产物中的孤儿文件和附属目录：目标目录下按
 * `${prefix}-*.md` 与同名目录识别托管产物，不在当前 skill 清单内的删除；
 * 不带该前缀的用户产物一律不动。
 */
export function cleanupOrphanFlatSkills(
	destDir: string,
	prefix: string,
	skillNames: string[],
): void {
	if (!existsSync(destDir)) return;
	const managedFiles = new Set(skillNames.map((n) => `${prefix}-${n}.md`));
	const managedDirs = new Set(skillNames.map((n) => `${prefix}-${n}`));
	for (const entry of readdirSync(destDir)) {
		if (!entry.startsWith(`${prefix}-`)) continue;
		const full = join(destDir, entry);
		if (entry.endsWith(".md")) {
			if (!managedFiles.has(entry)) rmSync(full, { force: true });
			continue;
		}
		if (statSync(full).isDirectory() && !managedDirs.has(entry)) {
			rmSync(full, { recursive: true, force: true });
		}
	}
}

/**
 * 清理前缀目录样式 skill 产物中的孤儿目录：目标目录下按 `${prefix}-` 前缀
 * 识别托管目录，不在当前 skill 清单内的删除（包里已删的 skill 随之消失）；
 * 不带该前缀的用户目录与所有文件一律不动。
 */
export function cleanupOrphanPrefixedDirs(
	destDir: string,
	prefix: string,
	skillNames: string[],
): void {
	if (!existsSync(destDir)) return;
	const managed = new Set(skillNames.map((n) => `${prefix}-${n}`));
	for (const entry of readdirSync(destDir)) {
		if (!entry.startsWith(`${prefix}-`)) continue;
		if (managed.has(entry)) continue;
		const full = join(destDir, entry);
		if (!statSync(full).isDirectory()) continue;
		rmSync(full, { recursive: true, force: true });
	}
}

const BASE_HOOK_FILES = ["session-start.js", "user-prompt-submit.js"];

const MANAGED_HOOK_FILES = [
	...BASE_HOOK_FILES,
	"pre-tool-use.js",
	"subagent-start.js",
	"subagent-stop.js",
	"qoder-user-prompt-submit.js",
	"telemetry-stop.js",
	"skill-invocation.js",
	"tool-observe.js",
	"completion-guard.js",
];

export interface CopyHookScriptsOptions {
	/** 要安装的 hook 脚本文件名清单 */
	hookFiles: string[];
	/**
	 * 平台 hook 配置文件路径。调用方应先用 removeHookCommands 清掉托管命令，
	 * 之后仍引用某废弃脚本的只剩用户自定义（链式）命令——此时保留脚本文件
	 * 并告警，删除会导致该命令每次触发报 Cannot find module。
	 */
	referencingConfigs?: string[];
}

function findReferencingConfig(
	hookFile: string,
	configPaths: string[],
): string | null {
	for (const configPath of configPaths) {
		try {
			if (readFileSync(configPath, "utf-8").includes(hookFile)) {
				return configPath;
			}
		} catch {
			// 配置不存在或不可读：视为无引用
		}
	}
	return null;
}

export function copySelectedHookScripts(
	packageRoot: string,
	destHooksDir: string,
	options: CopyHookScriptsOptions,
): number {
	mkdirSync(destHooksDir, { recursive: true });
	const selected = new Set(options.hookFiles);
	for (const hookFile of MANAGED_HOOK_FILES) {
		if (selected.has(hookFile)) continue;
		const destFile = join(destHooksDir, hookFile);
		if (!existsSync(destFile)) continue;
		const referencing = findReferencingConfig(
			hookFile,
			options.referencingConfigs ?? [],
		);
		if (referencing) {
			logWarn(
				`${referencing} 中仍有命令引用已废弃 hook 脚本 ${hookFile}，已保留该文件，请手动迁移这条自定义命令`,
			);
			continue;
		}
		rmSync(destFile, { force: true });
	}
	let copied = 0;
	for (const hookFile of options.hookFiles) {
		const hookSrc = join(packageRoot, "dist", "hooks", hookFile);
		if (existsSync(hookSrc)) {
			cpSync(hookSrc, join(destHooksDir, hookFile));
			copied++;
		}
	}
	return copied;
}

export interface CopyBaseHookScriptsOptions {
	/** 平台专属 hook（如 qoder），追加在基础清单之后 */
	extraHooks?: string[];
	/** 见 CopyHookScriptsOptions.referencingConfigs */
	referencingConfigs?: string[];
}

export function copyHookScripts(
	packageRoot: string,
	destHooksDir: string,
	options: CopyBaseHookScriptsOptions = {},
): number {
	// 基础清单只含父线程上下文 hook；平台专属 hook（如 qoder）由调用方经 extraHooks 传入
	return copySelectedHookScripts(packageRoot, destHooksDir, {
		hookFiles: [...BASE_HOOK_FILES, ...(options.extraHooks ?? [])],
		referencingConfigs: options.referencingConfigs,
	});
}
