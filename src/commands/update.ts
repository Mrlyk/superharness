import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import type { UpdateProjectOptions } from "../internal/update-project.js";
import { appendPendingEvent } from "../telemetry/sync.js";
import { getPackageRoot } from "../utils/fs.js";
import { log, logError, logSuccess } from "../utils/log.js";

interface PackageInfo {
	name: string;
	version: string;
}

export interface UpdateProcessResult {
	status: number | null;
	stdout: string;
	stderr: string;
	error?: Error;
}

export interface UpdateDependencies {
	execute(command: string, args: readonly string[]): UpdateProcessResult;
	importModule(specifier: string): Promise<unknown>;
	cwd(): string;
	currentPackageRoot(): string;
}

const PACKAGE_NAME = "superharness";
const INSTALL_ARGS = ["install", `${PACKAGE_NAME}@latest`, "-g"];
const ROOT_ARGS = ["root", "-g"];
const UPDATE_ENTRY = join("dist", "internal", "update-project.js");

function readPackageInfo(packageRoot: string): PackageInfo {
	const pkg = JSON.parse(
		readFileSync(join(packageRoot, "package.json"), "utf-8"),
	) as PackageInfo;
	if (pkg.name !== PACKAGE_NAME || !pkg.version) {
		throw new Error(`无效的 ${PACKAGE_NAME} package.json`);
	}
	return pkg;
}

function execute(
	command: string,
	args: readonly string[],
): UpdateProcessResult {
	const result = spawnSync(command, args, { encoding: "utf-8" });
	return {
		status: result.status,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
		error: result.error,
	};
}

function defaultDependencies(): UpdateDependencies {
	return {
		execute,
		importModule: (specifier) => import(specifier),
		cwd: () => process.cwd(),
		currentPackageRoot: getPackageRoot,
	};
}

/**
 * 记录 cli:update 低频事件到 pending-events.jsonl，供下次 Stop sync 捎带上报。
 * try/catch 兜底：telemetry 写入失败绝不影响 update 的退出码（计划决策 3）。
 * 仅在项目更新真正被调用后记录，避免污染早于项目校验阶段失败的既有幂等断言。
 */
function recordUpdateOutcome(
	projectDir: string,
	outcome: "success" | "failure",
	version: string,
): void {
	try {
		appendPendingEvent(projectDir, {
			event: "cli:update",
			detail: `version=${version} outcome=${outcome}`,
		});
	} catch {
		// telemetry 写入失败不得影响 update 的退出码
	}
}

function reportFailure(message: string, result?: UpdateProcessResult): number {
	logError(message);
	const diagnostics = [result?.stderr, result?.stdout, result?.error?.message]
		.filter((value): value is string => Boolean(value?.trim()))
		.flatMap((value) => value.split(/\r?\n/))
		.map((line) => line.trim())
		.filter(Boolean);
	for (const line of diagnostics) logError(line);
	return 1;
}

function resolveGlobalRoot(result: UpdateProcessResult): string | undefined {
	const roots = result.stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	return roots.length === 1 ? roots[0] : undefined;
}

function resolveLocalLink(
	installedRoot: string,
	currentPackageRoot: string,
): string | undefined {
	try {
		if (!lstatSync(installedRoot).isSymbolicLink()) return undefined;
		const installedRealPath = realpathSync(installedRoot);
		return installedRealPath === realpathSync(currentPackageRoot)
			? installedRealPath
			: undefined;
	} catch {
		return undefined;
	}
}

function isProjectUpdater(module: unknown): module is {
	PROJECT_UPDATE_API_VERSION: number;
	runProjectUpdate(options: UpdateProjectOptions): Promise<void>;
} {
	if (!module || typeof module !== "object") return false;
	const api = module as Record<string, unknown>;
	return (
		api.PROJECT_UPDATE_API_VERSION === 1 &&
		typeof api.runProjectUpdate === "function"
	);
}

export async function runUpdate(
	options: UpdateProjectOptions,
	dependencies: UpdateDependencies = defaultDependencies(),
): Promise<number> {
	const currentPackageRoot = dependencies.currentPackageRoot();
	let currentPackage: PackageInfo;
	try {
		currentPackage = readPackageInfo(currentPackageRoot);
	} catch (error) {
		return reportFailure(`无法读取当前 CLI 版本: ${(error as Error).message}`);
	}

	const rootResult = dependencies.execute("npm", ROOT_ARGS);
	if (rootResult.status !== 0)
		return reportFailure("无法解析 npm 全局包目录", rootResult);
	const globalRoot = resolveGlobalRoot(rootResult);
	if (!globalRoot) return reportFailure("npm 全局包目录无效", rootResult);

	const installedRoot = join(globalRoot, "superharness");
	const localLinkRoot = resolveLocalLink(installedRoot, currentPackageRoot);
	if (localLinkRoot)
		log(`当前已开启本地调试模式，使用本地 link: ${localLinkRoot}`);
	else {
		log(`正在升级 CLI: npm ${INSTALL_ARGS.join(" ")}`);
		const installResult = dependencies.execute("npm", INSTALL_ARGS);
		if (installResult.status !== 0)
			return reportFailure("CLI 自升级失败", installResult);
	}

	let installedPackage: PackageInfo;
	const entryPath = join(installedRoot, UPDATE_ENTRY);
	try {
		installedPackage = readPackageInfo(installedRoot);
		if (!existsSync(entryPath))
			throw new Error(`缺少项目更新入口: ${entryPath}`);
	} catch (error) {
		return reportFailure(`无法验证已安装 CLI: ${(error as Error).message}`);
	}

	if (currentPackage.version === installedPackage.version)
		logSuccess(`CLI 已是最新版本 (${installedPackage.version})`);
	else
		logSuccess(
			`CLI 已升级: ${currentPackage.version} → ${installedPackage.version}`,
		);

	const projectDir = dependencies.cwd();
	if (!existsSync(join(projectDir, ".superharness"))) return 0;

	let module: unknown;
	try {
		module = await dependencies.importModule(pathToFileURL(entryPath).href);
	} catch (error) {
		return reportFailure(
			`无法加载最新版项目更新入口: ${(error as Error).message}`,
		);
	}
	if (!isProjectUpdater(module))
		return reportFailure("最新版项目更新入口协议不兼容");

	try {
		await module.runProjectUpdate(options);
		recordUpdateOutcome(projectDir, "success", installedPackage.version);
		return 0;
	} catch (error) {
		recordUpdateOutcome(projectDir, "failure", installedPackage.version);
		return reportFailure(`项目更新失败: ${(error as Error).message}`);
	}
}

export const updateCommand = new Command("update")
	.description("先升级 CLI，再按需刷新当前项目")
	.option("-f, --force", "强制覆盖 spec 与配置文件 (需二次确认)", false)
	.option("-y, --yes", "所有交互默认 yes (CI 场景)", false)
	.option(
		"-p, --platforms <platforms>",
		"追加并刷新指定平台，逗号分隔 (合并进 config.yaml)",
	)
	.action(async (options: UpdateProjectOptions) => {
		const status = await runUpdate(options);
		if (status !== 0) process.exit(status);
	});
