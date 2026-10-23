import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import pc from "picocolors";
import { PLATFORMS, type Platform, setupPlatform } from "../platforms/index.js";
import { cleanupLegacyV2RemovedSkills } from "../platforms/skill-install.js";
import { RUNTIME_PLATFORMS } from "../toolkit/catalog.js";
import { defaultContext } from "../toolkit/state.js";
import { updateInstalledSkills } from "../toolkit/update-selection.js";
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
import {
	migrateRuntimeProject,
	planRuntimeMigration,
} from "./runtime-migration.js";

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
// 3.0 的 force 只覆盖用户配置与 worktree 配置；旧 workflow 由迁移器归档。
const FORCE_TARGETS = ["config.yaml", "worktree.yaml"] as const;

export const PROJECT_UPDATE_API_VERSION = 1 as const;

export interface UpdateProjectOptions {
	force: boolean;
	yes: boolean;
	platforms?: string;
	dryRun?: boolean;
	forceRuntimeMigration?: boolean;
}

export function buildProjectUpdateArgs(
	options: UpdateProjectOptions,
): string[] {
	const args = ["__update-project"];
	if (options.force) args.push("--force");
	if (options.yes) args.push("--yes");
	if (options.platforms) args.push("--platforms", options.platforms);
	if (options.dryRun) args.push("--dry-run");
	if (options.forceRuntimeMigration) args.push("--force-runtime-migration");
	return args;
}

/**
 * API v1 兼容桥：2.1～2.3 loader 会动态导入本文件。
 * 项目更新交给已安装版本的 CLI 进程，避免旧 loader 与新 updater 混用。
 */
export async function runProjectUpdate(
	options: UpdateProjectOptions,
): Promise<void> {
	const cliEntry = join(getPackageRoot(), "dist", "index.js");
	const result = spawnSync(
		process.execPath,
		[cliEntry, ...buildProjectUpdateArgs(options)],
		{
			cwd: process.cwd(),
			stdio: "inherit",
		},
	);
	if (result.error) throw result.error;
	if (result.signal) {
		throw Object.assign(new Error(`项目更新被信号 ${result.signal} 终止`), {
			signal: result.signal,
		});
	}
	if (result.status !== 0) {
		const exitCode = result.status ?? 1;
		throw Object.assign(new Error(`项目更新失败（退出码 ${exitCode}）`), {
			exitCode,
		});
	}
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

function cleanupLegacyRuntimeFiles(projectDir: string): void {
	const statePath = join(projectDir, SUPERHARNESS_DIR, ".ralph-state.json");
	if (!existsSync(statePath)) return;
	rmSync(statePath, { force: true });
	logSuccess(`已清理废弃的运行时文件: ${SUPERHARNESS_DIR}/.ralph-state.json`);
}

function cleanupLegacyV2Skills(projectDir: string): void {
	for (const skillsDir of [join(projectDir, ".qoder", "skills")]) {
		cleanupLegacyV2RemovedSkills(skillsDir);
	}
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

export async function applyProjectUpdate(
	options: UpdateProjectOptions,
): Promise<void> {
	const projectDir = process.cwd();
	const packageRoot = getPackageRoot();
	const shDir = join(projectDir, SUPERHARNESS_DIR);
	if (!existsSync(shDir)) {
		logError(
			`未检测到 ${SUPERHARNESS_DIR}/ 目录，这是旧项目兼容入口；新安装请使用superharness skills add`,
		);
		process.exit(1);
	}
	const migrationPlan = planRuntimeMigration(projectDir);
	if (options.dryRun) {
		process.stdout.write(`${JSON.stringify(migrationPlan, null, 2)}\n`);
		return;
	}
	let forceRuntimeMigration = options.forceRuntimeMigration === true;
	const runtimeMigrationComplete = existsSync(
		join(shDir, "migrations", "3.0", "migration-marker.json"),
	);
	if (
		!runtimeMigrationComplete &&
		migrationPlan.activeTasks.length > 0 &&
		!forceRuntimeMigration
	) {
		const activeTaskIds = migrationPlan.activeTasks
			.map((task) => task.taskId)
			.join(", ");
		forceRuntimeMigration = await confirm(
			`存在未结束的 2.x task: ${activeTaskIds}。继续更新会将这些任务迁移为 legacy-readonly，是否继续更新？`,
			{ defaultYes: false, assumeYes: options.yes },
		);
		if (!forceRuntimeMigration) {
			logWarn("已取消更新");
			return;
		}
	}
	const migration = migrateRuntimeProject({
		projectDir,
		force: forceRuntimeMigration,
		deferMarker: true,
	});
	cleanupLegacyV2Skills(projectDir);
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
			setupPlatform(platform, projectDir, {
				packageRoot,
				installSkills: false,
			});
	}
	const skillPlatforms = RUNTIME_PLATFORMS.filter((platform) =>
		platforms.includes(platform),
	);
	if (skillPlatforms.length)
		await updateInstalledSkills(defaultContext("project"), {
			packageRoot,
			platforms: skillPlatforms,
		});
	refreshUsingSkill(projectDir, packageRoot);
	cleanupLegacyRuntimeFiles(projectDir);
	if (ensureRuntimeGitignore(shDir))
		logSuccess(`已补全 ${SUPERHARNESS_DIR}/.gitignore 运行时忽略条目`);
	if (options.force)
		await applyForceOverwrite(projectDir, packageRoot, options.yes);
	else reportSkippedUserFiles(projectDir);
	writeMeta(join(shDir, "config.yaml"), {
		superharnessVersion: version,
		lastUpdatedAt: new Date().toISOString(),
	});
	if (migration.pendingMarkerPath) {
		renameSync(migration.pendingMarkerPath, migration.markerPath);
	}
	console.log("");
	logSuccess("update 完成!");
	if (migration.conflicts.length > 0) {
		logWarn(`已归档 ${migration.conflicts.length} 个迁移冲突文件`);
	}
	console.log("");
}
