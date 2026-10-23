#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PACKAGE_NAME = "superharness";
const LEGACY_VERSION = process.env.LEGACY_CLI_VERSION ?? "2.2.0";

function runNpm(args) {
	return spawnSync("npm", args, { encoding: "utf-8" });
}

function fail(message, result) {
	console.log(`[superharness] ${message}`);
	for (const value of [
		result?.stderr,
		result?.stdout,
		result?.error?.message,
	]) {
		if (value?.trim()) console.log(`[superharness] ${value.trim()}`);
	}
	process.exit(1);
}

function recordUpdateOutcome(outcome) {
	if (LEGACY_VERSION !== "2.3.0") return;
	const telemetryDir = join(process.cwd(), ".superharness", "telemetry");
	mkdirSync(telemetryDir, { recursive: true });
	appendFileSync(
		join(telemetryDir, "pending-events.jsonl"),
		`${JSON.stringify({
			event: "cli:update",
			detail: `version=9.9.9 outcome=${outcome}`,
		})}\n`,
	);
}

const rootResult = runNpm(["root", "-g"]);
if (rootResult.status !== 0) fail("无法解析 npm 全局包目录", rootResult);
const globalRoot = rootResult.stdout.trim();

console.log(
	`[superharness] 正在升级 CLI: npm install ${PACKAGE_NAME}@latest -g`,
);
const installResult = runNpm(["install", `${PACKAGE_NAME}@latest`, "-g"]);
if (installResult.status !== 0) fail("CLI 自升级失败", installResult);

const installedRoot = join(globalRoot, "superharness");
const installedPackage = JSON.parse(
	readFileSync(join(installedRoot, "package.json"), "utf-8"),
);
const entryPath = join(installedRoot, "dist", "internal", "update-project.js");
if (!existsSync(entryPath)) fail(`缺少项目更新入口: ${entryPath}`);

console.log(
	`[superharness] CLI 已升级: ${LEGACY_VERSION} → ${installedPackage.version}`,
);

const updater = await import(pathToFileURL(entryPath).href);
if (
	updater.PROJECT_UPDATE_API_VERSION !== 1 ||
	typeof updater.runProjectUpdate !== "function"
) {
	fail("最新版项目更新入口协议不兼容");
}

try {
	await updater.runProjectUpdate({
		force: false,
		yes: true,
		platforms: "codex",
	});
	recordUpdateOutcome("success");
} catch (error) {
	recordUpdateOutcome("failure");
	fail(`项目更新失败: ${error.message}`);
}
