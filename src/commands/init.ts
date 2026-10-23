import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import pc from "picocolors";
import { PLATFORMS, type Platform, setupPlatform } from "../platforms/index.js";
import {
	RUNTIME_PLATFORMS,
	capabilityCatalog,
	resolveSelection,
} from "../toolkit/catalog.js";
import { defaultCapabilities } from "../toolkit/default-selection.js";
import { installSelectionWithTools } from "../toolkit/e2e-tools.js";
import { selectSkills } from "../toolkit/interactive.js";
import { defaultContext } from "../toolkit/state.js";
import {
	ensureRuntimeGitignore,
	findSkill,
	getPackageRoot,
} from "../utils/fs.js";
import { log, logError, logSuccess, logWarn } from "../utils/log.js";
import { writeMeta } from "../utils/meta.js";
import { confirm } from "../utils/prompt.js";

const SUPERHARNESS_DIR = ".superharness";
const DEFAULT_PLATFORM: Platform = "codex";

const TEMPLATES = [
	"frontend",
	"backend",
	"ai-agent",
	"fullstack",
	"blank",
] as const;
type Template = (typeof TEMPLATES)[number];

function createSuperHarnessDir(projectDir: string, packageRoot: string): void {
	const shDir = join(projectDir, SUPERHARNESS_DIR);
	for (const dir of [
		shDir,
		join(shDir, "spec", "guides"),
		join(shDir, "tasks"),
		join(shDir, "workspace"),
	]) {
		mkdirSync(dir, { recursive: true });
	}

	// 写入 .gitignore 以排除运行时状态与本地学习记录（避免 worktree 合并冲突）
	ensureRuntimeGitignore(shDir);

	// 复制 using-superharness skill，供 session-start hook 注入使用
	const usingSkill = findSkill(packageRoot, "using-superharness");
	if (usingSkill) {
		writeFileSync(
			join(shDir, "using-superharness.md"),
			readFileSync(join(usingSkill.sourceDir, "SKILL.md"), "utf-8"),
		);
	}

	logSuccess(`已创建 ${SUPERHARNESS_DIR}/ 目录`);
}

function copySpecTemplate(
	projectDir: string,
	template: Template,
	packageRoot: string,
): void {
	const srcDir = join(packageRoot, "spec-templates", template);
	const destDir = join(projectDir, SUPERHARNESS_DIR, "spec");

	if (!existsSync(srcDir)) {
		logWarn(`模板 "${template}" 未找到，使用 blank`);
		return;
	}

	cpSync(srcDir, destDir, { recursive: true });
	logSuccess(`已复制规范模板: ${pc.bold(template)}`);
}

type DetectedProject = {
	label: string;
	verifyCommands: string[];
};

function detectProject(projectDir: string): DetectedProject {
	const has = (name: string) => existsSync(join(projectDir, name));
	const hasExt = (ext: string) => {
		try {
			return readdirSync(projectDir).some((f) => f.endsWith(ext));
		} catch {
			return false;
		}
	};

	if (has("package.json"))
		return { label: "JS/TS", verifyCommands: ["npm test", "npx tsc --noEmit"] };
	if (
		has("pyproject.toml") ||
		has("requirements.txt") ||
		has("Pipfile") ||
		has("setup.py")
	)
		return { label: "Python", verifyCommands: ["pytest"] };
	if (has("pom.xml")) return { label: "Maven", verifyCommands: ["mvn test"] };
	if (has("build.gradle") || has("build.gradle.kts"))
		return { label: "Gradle", verifyCommands: ["./gradlew test"] };
	if (has("Package.swift"))
		return { label: "Swift (SPM)", verifyCommands: ["swift test"] };
	if (hasExt(".xcodeproj"))
		return { label: "Swift (Xcode)", verifyCommands: [] };
	return { label: "未识别", verifyCommands: [] };
}

function renderVerifyBlock(cmds: string[]): string {
	if (cmds.length === 0)
		return "  []  # TODO: 根据你的项目补充 verify 命令 (e.g., xcodebuild test -scheme ...)";
	return cmds.map((c) => `  - ${c}`).join("\n");
}

function copyInitTemplates(
	projectDir: string,
	packageRoot: string,
	platforms: Platform[],
): void {
	const templatesDir = join(packageRoot, "templates");
	const shDir = join(projectDir, SUPERHARNESS_DIR);

	const templateFiles: Record<string, string> = {
		"config.yaml.hbs": "config.yaml",
		"worktree.yaml.hbs": "worktree.yaml",
	};

	const detected = detectProject(projectDir);
	const verifyBlock = renderVerifyBlock(detected.verifyCommands);
	const platformsBlock = (platforms.length ? platforms : [DEFAULT_PLATFORM])
		.map((p) => `  - ${p}`)
		.join("\n");

	for (const [src, dest] of Object.entries(templateFiles)) {
		const srcPath = join(templatesDir, src);
		const destPath = join(shDir, dest);
		if (existsSync(srcPath)) {
			const content = readFileSync(srcPath, "utf-8");
			const projectName = projectDir.split("/").pop() || "my-project";
			const rendered = content
				.replaceAll("{{projectName}}", projectName)
				.replaceAll("{{verifyCommands}}", verifyBlock)
				.replaceAll("{{platformsBlock}}", platformsBlock);
			writeFileSync(destPath, rendered);
		}
	}
	logSuccess(`已生成配置文件 (检测到 ${pc.bold(detected.label)} 项目)`);
}

function readPackageVersion(packageRoot: string): string {
	try {
		const pkg = JSON.parse(
			readFileSync(join(packageRoot, "package.json"), "utf-8"),
		) as { version: string };
		return pkg.version;
	} catch {
		return "0.0.0";
	}
}

export const initCommand = new Command("init")
	.description("在当前项目中初始化 superharness")
	.option(
		"-p, --platforms <platforms>",
		"AI 平台列表，逗号分隔",
		DEFAULT_PLATFORM,
	)
	.option(
		"-t, --template <template>",
		"规范模板 (frontend|backend|ai-agent|fullstack|blank)",
		"blank",
	)
	.option("-f, --force", "已初始化时强制覆盖 (需二次确认)", false)
	.option(
		"-s, --skill <skill>",
		"安装能力（可重复或逗号分隔，* 代表全部）",
		(value, prior: string[]) => [...prior, value],
		[],
	)
	.option("-y, --yes", "跳过交互，未指定能力时安装核心研发与 E2E 默认项", false)
	.action(
		async (options: {
			platforms: string;
			template: string;
			force: boolean;
			yes: boolean;
			skill: string[];
		}) => {
			const projectDir = process.cwd();
			const packageRoot = getPackageRoot();
			const platforms = options.platforms
				.split(",")
				.map((p) => p.trim()) as Platform[];
			const template = options.template as Template;
			const shDir = join(projectDir, SUPERHARNESS_DIR);

			if (existsSync(shDir)) {
				if (!options.force) {
					console.log("");
					logError(`检测到项目已初始化 (${SUPERHARNESS_DIR}/ 已存在)`);
					log("重新运行 init 会覆盖你的 spec 规范目录与配置文件。");
					log(`→ 要更新工具，请运行: ${pc.bold("superharness update")}`);
					log(
						`→ 确实要重置项目，请运行: ${pc.bold("superharness init --force")}`,
					);
					console.log("");
					process.exit(1);
				}
				console.log("");
				logWarn(`--force 将覆盖现有 ${SUPERHARNESS_DIR}/ 内容`);
				const ok = await confirm("确认重置？", {
					defaultYes: false,
					assumeYes: options.yes,
				});
				if (!ok) {
					logWarn("已取消");
					process.exit(0);
				}
			}

			const isDefaultPlatform =
				platforms.length === 1 && platforms[0] === DEFAULT_PLATFORM;

			console.log("");
			log(`正在初始化: ${pc.bold(projectDir)}`);
			console.log("");

			const validPlatforms = platforms.filter((p): p is Platform =>
				(PLATFORMS as readonly string[]).includes(p),
			);

			const requested = options.skill
				.flatMap((value) => value.split(","))
				.filter(Boolean);
			const catalog = capabilityCatalog(packageRoot);
			const selected = requested.length
				? requested
				: options.yes
					? defaultCapabilities(catalog)
					: await selectSkills(packageRoot);
			const toolkitPlatforms = RUNTIME_PLATFORMS.filter((platform) =>
				validPlatforms.includes(platform),
			);
			// Validate choices before creating project files or provisioning tools.
			for (const platform of toolkitPlatforms)
				resolveSelection(catalog, { skills: selected, platforms: [platform] });
			if (toolkitPlatforms.length) {
				const installed = await installSelectionWithTools({
					...defaultContext("project"),
					runtime: true,
					replace: options.force,
					packageRoot,
					skills: selected,
					platforms: toolkitPlatforms,
				});

				logSuccess(`已安装 ${installed.skills.length} 项技能`);
			}

			createSuperHarnessDir(projectDir, packageRoot);
			copySpecTemplate(projectDir, template, packageRoot);
			copyInitTemplates(projectDir, packageRoot, validPlatforms);

			console.log("");
			if (isDefaultPlatform) {
				log(
					`平台: ${pc.bold(DEFAULT_PLATFORM)} ${pc.dim("(默认，使用 --platforms 可更改)")}`,
				);
			} else {
				log(`平台: ${pc.bold(platforms.join(", "))}`);
			}
			for (const platform of platforms) {
				if (!PLATFORMS.includes(platform)) {
					logWarn(`未知平台 "${platform}"，已跳过`);
					continue;
				}
				setupPlatform(platform, projectDir, {
					packageRoot,
					installSkills: false,
				});
			}

			const version = readPackageVersion(packageRoot);
			writeMeta(join(shDir, "config.yaml"), {
				superharnessVersion: version,
				lastUpdatedAt: new Date().toISOString(),
			});

			console.log("");
			logSuccess("初始化完成!");
			log("下一步: 重新打开 AI 会话以加载 Superharness 能力索引");
			log(`编辑 ${pc.dim(".superharness/spec/")} 自定义项目规范`);
			console.log("");
		},
	);
