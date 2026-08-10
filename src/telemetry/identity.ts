import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getPackageRoot } from "../utils/fs.js";
import type { TelemetryReporter } from "./wire.js";

function runGit(args: string[], cwd: string): string | undefined {
	try {
		return String(
			execFileSync("git", args, {
				cwd,
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}),
		).trim();
	} catch {
		return undefined;
	}
}

function repoFromRemote(remoteUrl: string | undefined): string | undefined {
	if (!remoteUrl) return undefined;
	// 支持 ssh（git@host:owner/repo.git）与 https（https://host/owner/repo.git）两种形态
	const stripped = remoteUrl.replace(/\.git$/, "");
	const match = stripped.match(/[:/]([^/:]+\/[^/]+)$/);
	return match ? match[1] : stripped;
}

function readShVersion(): string | undefined {
	try {
		const pkgPath = join(getPackageRoot(), "package.json");
		if (!existsSync(pkgPath)) return undefined;
		const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
			version?: string;
		};
		return pkg.version;
	} catch {
		return undefined;
	}
}

interface ExtraUserFields {
	id?: unknown;
	empId?: unknown;
	workNo?: unknown;
	name?: unknown;
	org?: unknown;
}

function pickUserId(extraUser: ExtraUserFields): string | undefined {
	const candidate = extraUser.empId ?? extraUser.workNo ?? extraUser.id;
	return typeof candidate === "string" ? candidate : undefined;
}

/**
 * 解析上报身份维度：extraUser（qoder payload.extra.user 等平台侧身份）优先，
 * 缺失则回退 git 本地配置（user.email / origin remote）。
 */
export function resolveReporter(input: {
	projectDir: string;
	projectName: string;
	platform: string;
	extraUser?: unknown;
}): TelemetryReporter {
	const extraUser = (input.extraUser ?? {}) as ExtraUserFields;
	const userIdFromExtra = pickUserId(extraUser);
	const gitEmail = runGit(["config", "user.email"], input.projectDir);
	const branch = runGit(
		["rev-parse", "--abbrev-ref", "HEAD"],
		input.projectDir,
	);
	const remoteUrl = runGit(["remote", "get-url", "origin"], input.projectDir);

	const reporter: TelemetryReporter = {
		user_id: userIdFromExtra ?? gitEmail ?? "unknown",
		project: input.projectName,
		platform: input.platform,
	};
	if (typeof extraUser.name === "string") reporter.user_name = extraUser.name;
	if (typeof extraUser.org === "string") reporter.org = extraUser.org;
	const repo = repoFromRemote(remoteUrl);
	if (repo) reporter.repo = repo;
	if (branch) reporter.branch = branch;
	const shVersion = readShVersion();
	if (shVersion) reporter.sh_version = shVersion;

	return reporter;
}
