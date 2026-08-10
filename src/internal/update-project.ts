import {
	cpSync,
	existsSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import pc from "picocolors";
import { PLATFORMS, type Platform, setupPlatform } from "../platforms/index.js";
import {
	ensureRuntimeGitignore,
	findSkill,
	getPackageRoot,
} from "../utils/fs.js";
import { log, logError, logSuccess, logWarn } from "../utils/log.js";
import {
	readPlatforms,
	readProjectName,
	writeMeta,
	writePlatforms,
} from "../utils/meta.js";
import { confirm } from "../utils/prompt.js";

const SUPERHARNESS_DIR = ".superharness";
const DEFAULT_PLATFORM: Platform = "codex";
const PLATFORM_MARKERS: Record<Platform, string[]> = {
	"claude-code": [".claude/commands/superharness"],
	codex: [".codex/skills", ".agents/skills", ".codex/hooks.json"],
	cursor: [".cursor/skills", ".cursor/commands"],
	qoder: [".qoder/skills"],
	gemini: [".gemini"],
	copilot: [".github/copilot"],
};
// workflow.md 属托管文件，不由用户维护，常规 update 即整文件覆盖，不进 force 清单
const FORCE_TARGETS = ["config.yaml", "worktree.yaml"] as const;

// 存量项目 update 时补齐 telemetry 默认配置；已有 telemetry 块（含显式关闭）不覆盖
// endpoint/api_key 与 templates/config.yaml.hbs 的 telemetry 块双份硬编码，改任一处必须同步另一处
// （模板逐字渲染进用户项目，放不了指向仓库内部的注释，只能在这里单向互指）
const TELEMETRY_DEFAULT_BLOCK = [
	"telemetry:",
	"  enabled: false",
	"  endpoint: ",
	"  api_key: ",
	"",
].join("\n");

function insertBeforeMeta(content: string, block: string): string {
	const match = content.match(/(?:^|\n)_meta:/);
	if (match?.index === undefined) {
		const sep = content.endsWith("\n") ? "\n" : "\n\n";
		return `${content}${sep}${block}`;
	}
	const head = content.slice(0, match.index);
	const sep = head === "" || head.endsWith("\n") ? "" : "\n";
	return `${head}${sep}${block}${content.slice(match.index)}`;
}

function ensureTelemetryDefaults(configPath: string): boolean {
	if (!existsSync(configPath)) return false;
	const content = readFileSync(configPath, "utf-8");
	if (/^telemetry:/m.test(content)) return false;
	writeFileSync(configPath, insertBeforeMeta(content, TELEMETRY_DEFAULT_BLOCK));
	return true;
}

export const PROJECT_UPDATE_API_VERSION = 1 as const;

export interface UpdateProjectOptions {
	force: boolean;
	yes: boolean;
	platforms?: string;
}

function readPackageVersion(packageRoot: string): string {
	const pkg = JSON.parse(
		readFileSync(join(packageRoot, "package.json"), "utf-8"),
	) as { version: string };
	return pkg.version;
}

function detectPlatformsFromFs(projectDir: string): Platform[] {
	return PLATFORMS.filter((platform) =>
		PLATFORM_MARKERS[platform].some((marker) =>
			existsSync(join(projectDir, marker)),
		),
	);
}

function resolvePlatforms(projectDir: string): Platform[] {
	const fromConfig = readPlatforms(
		join(projectDir, SUPERHARNESS_DIR, "config.yaml"),
	);
	if (!fromConfig?.length) return detectPlatformsFromFs(projectDir);
	const valid = fromConfig.filter((platform): platform is Platform =>
		(PLATFORMS as readonly string[]).includes(platform),
	);
	for (const platform of fromConfig) {
		if (!(valid as string[]).includes(platform)) {
			logWarn(
				`config.yaml 中的平台 "${platform}" 无效，已忽略（合法值: ${PLATFORMS.join(", ")}）`,
			);
		}
	}
	return valid;
}

function resolveProjectName(projectDir: string): string {
	return (
		readProjectName(join(projectDir, SUPERHARNESS_DIR, "config.yaml")) ??
		projectDir.split("/").pop() ??
		"my-project"
	);
}

function parsePlatformsOption(raw: string): Platform[] {
	const requested = raw
		.split(",")
		.map((platform) => platform.trim())
		.filter(Boolean);
	const invalid = requested.filter(
		(platform) => !(PLATFORMS as readonly string[]).includes(platform),
	);
	if (invalid.length) {
		logError(
			`无效平台: ${invalid.join(", ")}（合法值: ${PLATFORMS.join(", ")}）`,
		);
		process.exit(1);
	}
	return requested as Platform[];
}

function refreshUsingSkill(projectDir: string, packageRoot: string): void {
	const usingSkill = findSkill(packageRoot, "using-superharness");
	if (!usingSkill) return;
	writeFileSync(
		join(projectDir, SUPERHARNESS_DIR, "using-superharness.md"),
		readFileSync(join(usingSkill.sourceDir, "SKILL.md"), "utf-8"),
	);
	logSuccess("已更新 .superharness/using-superharness.md");
}

async function applyForceOverwrite(
	projectDir: string,
	packageRoot: string,
	assumeYes: boolean,
): Promise<void> {
	const shDir = join(projectDir, SUPERHARNESS_DIR);
	const targets = FORCE_TARGETS.map((file) => `${SUPERHARNESS_DIR}/${file}`);
	if (existsSync(join(shDir, "spec")))
		targets.push(`${SUPERHARNESS_DIR}/spec/ (重置为 blank 模板)`);
	console.log("");
	logError("--force 将覆盖以下用户文件:");
	for (const target of targets) log(`  - ${pc.red(target)}`);
	if (!(await confirm("确认覆盖？", { defaultYes: false, assumeYes }))) {
		logWarn("已取消 --force 覆盖");
		return;
	}
	const platforms = resolvePlatforms(projectDir);
	const platformsBlock = (platforms.length ? platforms : [DEFAULT_PLATFORM])
		.map((platform) => `  - ${platform}`)
		.join("\n");
	for (const file of FORCE_TARGETS) {
		const source = join(packageRoot, "templates", `${file}.hbs`);
		if (!existsSync(source)) continue;
		const rendered = readFileSync(source, "utf-8")
			.replaceAll("{{projectName}}", resolveProjectName(projectDir))
			.replaceAll("{{platformsBlock}}", platformsBlock)
			.replaceAll(
				"{{verifyCommands}}",
				"  []  # TODO: 根据你的项目补充 verify 命令",
			);
		writeFileSync(join(shDir, file), rendered);
		logSuccess(`已覆盖 ${SUPERHARNESS_DIR}/${file}`);
	}
	const blankSpec = join(packageRoot, "spec-templates", "blank");
	const specDestination = join(shDir, "spec");
	if (existsSync(blankSpec)) {
		if (existsSync(specDestination))
			rmSync(specDestination, { recursive: true, force: true });
		cpSync(blankSpec, specDestination, { recursive: true });
		logSuccess(`已重置 ${SUPERHARNESS_DIR}/spec/`);
	}
}

// workflow.md 由 superharness 托管，用户不手动维护，每次 update 整文件覆盖
function overwriteWorkflow(projectDir: string, packageRoot: string): void {
	const source = join(packageRoot, "templates", "workflow.md.hbs");
	if (!existsSync(source)) return;
	const rendered = readFileSync(source, "utf-8").replaceAll(
		"{{projectName}}",
		resolveProjectName(projectDir),
	);
	writeFileSync(join(projectDir, SUPERHARNESS_DIR, "workflow.md"), rendered);
	logSuccess(`已更新 ${SUPERHARNESS_DIR}/workflow.md`);
}

function cleanupLegacyRuntimeFiles(projectDir: string): void {
	const statePath = join(projectDir, SUPERHARNESS_DIR, ".ralph-state.json");
	if (!existsSync(statePath)) return;
	rmSync(statePath, { force: true });
	logSuccess(`已清理废弃的运行时文件: ${SUPERHARNESS_DIR}/.ralph-state.json`);
}

function reportSkippedUserFiles(projectDir: string): void {
	const shDir = join(projectDir, SUPERHARNESS_DIR);
	const skipped = [
		...(existsSync(join(shDir, "spec")) ? [`${SUPERHARNESS_DIR}/spec/`] : []),
		...FORCE_TARGETS.filter((file) => existsSync(join(shDir, file))).map(
			(file) => `${SUPERHARNESS_DIR}/${file}`,
		),
	];
	if (!skipped.length) return;
	console.log("");
	log(pc.dim("已跳过用户文件 (使用 --force 强制覆盖):"));
	for (const file of skipped) log(pc.dim(`  ⏭  ${file}`));
}

export async function runProjectUpdate(
	options: UpdateProjectOptions,
): Promise<void> {
	const projectDir = process.cwd();
	const packageRoot = getPackageRoot();
	const shDir = join(projectDir, SUPERHARNESS_DIR);
	if (!existsSync(shDir)) {
		logError(
			`未检测到 ${SUPERHARNESS_DIR}/ 目录，请先运行 ${pc.bold("superharness init")}`,
		);
		process.exit(1);
	}
	const requested = options.platforms
		? parsePlatformsOption(options.platforms)
		: [];
	const version = readPackageVersion(packageRoot);
	console.log("");
	log(`正在更新: ${pc.bold(projectDir)} (当前 superharness ${version})`);
	const platforms = [
		...new Set([...resolvePlatforms(projectDir), ...requested]),
	];
	if (
		requested.length &&
		writePlatforms(join(shDir, "config.yaml"), platforms)
	) {
		logSuccess(`已更新 config.yaml platforms: ${platforms.join(", ")}`);
	}
	if (!platforms.length) {
		logWarn("未在 config.yaml 或项目目录中检测到任何平台，跳过平台资源刷新");
	} else {
		console.log("");
		log(`将刷新平台: ${pc.bold(platforms.join(", "))}`);
		for (const platform of platforms)
			setupPlatform(platform, projectDir, packageRoot);
	}
	refreshUsingSkill(projectDir, packageRoot);
	cleanupLegacyRuntimeFiles(projectDir);
	if (ensureRuntimeGitignore(shDir))
		logSuccess(`已补全 ${SUPERHARNESS_DIR}/.gitignore 运行时忽略条目`);
	if (ensureTelemetryDefaults(join(shDir, "config.yaml")))
		logSuccess("已为 config.yaml 注入 telemetry 默认配置 (enabled: true)");
	if (options.force)
		await applyForceOverwrite(projectDir, packageRoot, options.yes);
	else reportSkippedUserFiles(projectDir);
	overwriteWorkflow(projectDir, packageRoot);
	writeMeta(join(shDir, "config.yaml"), {
		superharnessVersion: version,
		lastUpdatedAt: new Date().toISOString(),
	});
	console.log("");
	logSuccess("update 完成!");
	console.log("");
}
