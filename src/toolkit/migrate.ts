import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { prepareAgents } from "./agents.js";
import { helperCommand } from "./bridge.js";
import { TOOLKIT_PLATFORMS, type ToolkitPlatform } from "./catalog.js";
import { installSelectionWithTools } from "./e2e-tools.js";
import { mergeHookEvent } from "./hook-jsonc.js";
import { withInstallLock } from "./install-lock.js";
import { legacyHookFiles } from "./legacy-hook-files.js";
import {
	type InstallContext,
	type InstallManifest,
	manifestPath,
	readManifest,
	skillAssetPaths,
	treeDigest,
} from "./state.js";
import {
	type FileChange,
	applyFileChanges,
	assertSafeTarget,
} from "./transaction.js";

function hookCommands(
	context: InstallContext,
	platform: ToolkitPlatform,
): Set<string> {
	const host = platform === "claude-code" ? "claude" : platform;
	const result = new Set([
		`${helperCommand(context)} context --platform ${platform}`,
		`${helperCommand(context)} observe hook --platform ${platform}`,
	]);
	for (const file of [
		"session-start",
		"user-prompt-submit",
		"qoder-user-prompt-submit",
		"telemetry-stop",
		"skill-invocation",
		"pre-tool-use",
		"subagent-start",
		"subagent-stop",
		"tool-observe",
		"completion-guard",
	]) {
		for (const path of [
			`.${host}/hooks/${file}.js`,
			`"$(git rev-parse --show-toplevel)/.${host}/hooks/${file}.js"`,
			`"\${CLAUDE_PROJECT_DIR}/.${host}/hooks/${file}.js"`,
		]) {
			result.add(`node ${path}`);
			result.add(`node ${path} --platform ${platform}`);
		}
	}
	return result;
}

function cleanHooks(
	context: InstallContext,
	platform: ToolkitPlatform,
): FileChange[] {
	const host = platform === "claude-code" ? "claude" : platform;
	const target = join(
		context.projectDir,
		`.${host}`,
		["codex", "cursor"].includes(platform) ? "hooks.json" : "settings.json",
	);
	if (!existsSync(target)) return [];
	assertSafeTarget(context.projectDir, target);
	const original = readFileSync(target, "utf8");
	let content = original;
	const errors: import("jsonc-parser").ParseError[] = [];
	const config = parse(original, errors, { allowTrailingComma: true });
	if (
		errors.length ||
		!config ||
		typeof config !== "object" ||
		Array.isArray(config)
	)
		throw new Error(`宿主配置无法解析，已保留: ${target}`);
	for (const event of Object.keys(config.hooks || {})) {
		for (const command of hookCommands(context, platform)) {
			const entries = parse(content).hooks?.[event] || [];
			if (!Array.isArray(entries)) throw new Error(`Hook 配置无效: ${target}`);
			content = mergeHookEvent(content, {
				event,
				entries,
				command,
				cursor: platform === "cursor",
				empty: false,
			});
		}
	}
	if (content === original) return [];
	const remaining = parse(content);
	const empty =
		Object.keys(remaining).every(
			(key) => key === "version" || key === "hooks",
		) &&
		Object.values(remaining.hooks || {}).every(
			(entries) => Array.isArray(entries) && entries.length === 0,
		);
	return [{ target, expectedContent: original, ...(empty ? {} : { content }) }];
}

function migrationPlan(context: InstallContext) {
	if (!existsSync(manifestPath(context)))
		throw new Error(
			"项目没有可核对的安装清单，已保留全部文件；请先用旧版更新补齐清单。",
		);
	const manifest = readManifest(context);
	const manifestContent = readFileSync(manifestPath(context), "utf8");
	if (JSON.stringify(manifest) !== JSON.stringify(JSON.parse(manifestContent)))
		throw new Error("安装清单发生变化，请重新预览。");
	const skills = manifest.skills.filter((skill) =>
		TOOLKIT_PLATFORMS.some((platform) => platform === skill.platform),
	);
	const paths = [
		...new Set(skills.flatMap((skill) => skillAssetPaths(context, skill))),
	];
	for (const path of paths) {
		assertSafeTarget(context.projectDir, path);
		if (
			existsSync(path) &&
			!skills.some(
				(skill) =>
					skillAssetPaths(context, skill).includes(path) &&
					(skill.digest === treeDigest(path) ||
						skill.digest === treeDigest(path, true)),
			)
		)
			throw new Error(`技能已被修改，迁移前请处理冲突: ${path}`);
	}
	const platforms = [...new Set(skills.map((skill) => skill.platform))];
	return { manifest, manifestContent, skills, paths, platforms };
}

export async function migrateToGlobal(
	installation: InstallContext,
	options: { packageRoot: string; dryRun: boolean; expectedPlan?: string },
) {
	const context: InstallContext = { ...installation, scope: "project" };
	const plan = migrationPlan(context);
	const changes = plan.platforms.flatMap((platform) =>
		cleanHooks(context, platform),
	);
	changes.push(...legacyHookFiles(context, options.packageRoot, changes));
	// Validate owned agents before provisioning the global replacement.
	const next: InstallManifest = structuredClone(plan.manifest);
	// Legacy agents have no manifest entry. Adopt only byte-identical canonical files.
	prepareAgents(context, next, {
		packageRoot: options.packageRoot,
		platforms: plan.platforms,
	});
	changes.push(
		...prepareAgents(context, next, {
			platforms: plan.platforms,
			remove: true,
		}).filter((change) => existsSync(change.target)),
	);
	const result = {
		project: context.projectDir,
		skills: plan.skills.map(({ name, platform }) => ({ name, platform })),
		removed: [...plan.paths, ...changes.map((change) => change.target)],
		dryRun: options.dryRun,
		fingerprint: createHash("sha256")
			.update(
				JSON.stringify({
					project: context.projectDir,
					manifest: plan.manifestContent,
					paths: plan.paths,
					originals: changes.map(({ target, expectedContent }) => [
						target,
						expectedContent,
					]),
				}),
			)
			.digest("hex"),
	};
	if (
		options.expectedPlan !== undefined &&
		result.fingerprint !== options.expectedPlan
	)
		throw new Error("项目安装内容已变化，请重新预览并确认迁移。");
	if (options.dryRun || !plan.skills.length) return result;
	const global = { ...context, scope: "global" as const };
	for (const platform of plan.platforms)
		await installSelectionWithTools({
			...global,
			packageRoot: options.packageRoot,
			platforms: [platform],
			skills: plan.skills
				.filter((skill) => skill.platform === platform)
				.map((skill) => skill.name),
			protectExisting: true,
		});
	withInstallLock(context, () => {
		// Abort if the project changed while tools or global assets were installed.
		const current = migrationPlan(context);
		if (current.manifestContent !== plan.manifestContent)
			throw new Error("项目安装清单发生变化，请重新预览迁移。");
		const installed = readManifest(global);
		for (const skill of plan.skills) {
			const replacement = installed.skills.find(
				(item) => item.platform === skill.platform && item.name === skill.name,
			);
			if (
				!replacement ||
				!skillAssetPaths(global, replacement).every(
					(path) => existsSync(path) && treeDigest(path) === replacement.digest,
				)
			)
				throw new Error(`全局替代尚未验证: ${skill.name}`);
		}
		next.skills = next.skills.filter(
			(skill) => !plan.platforms.includes(skill.platform),
		);
		applyFileChanges(
			[
				...plan.paths.filter(existsSync).map((target) => ({
					target,
					expectedDigest: `${lstatSync(target).isDirectory() ? "d" : "f"}:${treeDigest(target)}`,
				})),
				...changes,
				{
					target: manifestPath(context),
					expectedContent: plan.manifestContent,
					content: `${JSON.stringify(next, null, 2)}\n`,
				},
			],
			context,
		);
	});
	return result;
}
