import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { resolveGitCommonDirectory } from "../utils/task-store.js";

// coverage.command 是纯文档性声明（项目自跑覆盖率的方式），CLI 不解析不执行（计划决策 4）。
export interface TelemetryCoverageConfig {
	lcovPath: string;
}

export interface TelemetryConfig {
	enabled: boolean;
	endpoint: string;
	apiKey: string;
	projectName: string;
	platforms: string[];
	coverage?: TelemetryCoverageConfig;
}

function fallbackProjectName(projectDir: string): string {
	try {
		return basename(dirname(resolveGitCommonDirectory(projectDir)));
	} catch {
		return basename(projectDir);
	}
}

function configuredProjectName(
	raw: Record<string, unknown>,
	projectDir: string,
): string {
	const project = raw.project as Record<string, unknown> | undefined;
	const name = project?.name;
	return typeof name === "string" && name.trim()
		? name.trim()
		: fallbackProjectName(projectDir);
}

/**
 * 读取 config.yaml 的 telemetry 段。
 * 缺段 / enabled !== true / 缺 endpoint 或 api_key / yaml 解析失败均返回 null（短路语义）。
 */
export function loadTelemetryConfig(
	projectDir: string,
): TelemetryConfig | null {
	const configPath = join(projectDir, ".superharness", "config.yaml");
	if (!existsSync(configPath)) return null;

	let raw: Record<string, unknown>;
	try {
		raw = parseYaml(readFileSync(configPath, "utf-8")) as Record<
			string,
			unknown
		>;
	} catch {
		return null;
	}
	if (!raw || typeof raw !== "object") return null;

	const telemetry = raw.telemetry as Record<string, unknown> | undefined;
	if (!telemetry || telemetry.enabled !== true) return null;

	const endpoint = telemetry.endpoint;
	const apiKey = telemetry.api_key;
	if (typeof endpoint !== "string" || typeof apiKey !== "string") return null;

	const platforms = Array.isArray(raw.platforms)
		? raw.platforms.filter(
				(platform): platform is string =>
					typeof platform === "string" && platform.trim().length > 0,
			)
		: [];
	const config: TelemetryConfig = {
		enabled: true,
		endpoint,
		apiKey,
		projectName: configuredProjectName(raw, projectDir),
		platforms,
	};

	const coverage = telemetry.coverage as Record<string, unknown> | undefined;
	if (coverage && typeof coverage.lcov_path === "string") {
		config.coverage = { lcovPath: coverage.lcov_path };
	}

	return config;
}
