import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { basename, join } from "node:path";
import { installOne } from "../platforms/skill-install.js";
import { runtimeGitignoreContent } from "../utils/fs.js";
import { prepareAgents } from "./agents.js";
import { prepareBridges, shellQuote } from "./bridge.js";
import {
	type ToolkitPlatform,
	capabilityCatalog,
	resolveSelection,
} from "./catalog.js";
import { withInstallLock } from "./install-lock.js";
import { bindMcpCommands, prepareMcpChanges } from "./mcp-config.js";
import { prepareStandaloneSkill } from "./render.js";
import { isRuntimeProject } from "./runtime-layout.js";
import {
	installationLocation,
	sharedToolSelections,
} from "./skill-locations.js";
import {
	type InstallContext,
	installRoot,
	manifestPath,
	readManifest,
	skillAssetPaths,
	treeDigest,
} from "./state.js";
import { writeToolEnvironment } from "./tool-environment.js";
import { prepareTools } from "./tool-packages.js";
import {
	type FileChange,
	applyFileChanges,
	assertSafeTarget,
} from "./transaction.js";

export interface SelectionInput extends InstallContext {
	packageRoot: string;
	skills: string[];
	platforms: readonly ToolkitPlatform[];
	e2eRuntime?: string;
	updateOnly?: boolean;
	replace?: boolean;
	protectExisting?: boolean;
}

export function installSelection(input: SelectionInput) {
	return withInstallLock(input, () => installUnlocked(input));
}

function installUnlocked(input: SelectionInput) {
	const catalog = capabilityCatalog(input.packageRoot);
	const manifest = readManifest(input);
	if (!input.platforms.length) throw new Error("请选择能力和宿主。");
	const selections = [...new Set(input.platforms)].map((platform) => {
		const selected = input.updateOnly
			? catalog.filter(
					(skill) =>
						input.skills.includes(skill.name) &&
						manifest.skills.some(
							(item) =>
								item.platform === platform &&
								item.name === skill.name &&
								skillAssetPaths(input, item).some(existsSync),
						),
				)
			: resolveSelection(catalog, {
					skills: input.skills,
					platforms: [platform],
				});
		if (input.updateOnly) {
			const missing = [
				...new Set(
					selected
						.flatMap((skill) => skill.requires)
						.filter(
							(name) =>
								!manifest.skills.some(
									(item) =>
										item.platform === platform &&
										item.name === name &&
										skillAssetPaths(input, item).some(existsSync),
								),
						),
				),
			];
			if (missing.length)
				console.warn(
					`新增依赖未安装：${missing.join(", ")}。请使用 skills add 主动补装。`,
				);
		}
		const requested = input.skills.includes("*")
			? selected.map((skill) => skill.name)
			: input.skills;
		const closures = requested.map((name) => ({
			name,
			members: input.updateOnly
				? manifest.skills
						.filter(
							(item) =>
								item.platform === platform && item.requiredBy.includes(name),
						)
						.map((item) => item.name)
				: resolveSelection(catalog, {
						skills: [name],
						platforms: [platform],
					}).map((skill) => skill.name),
		}));
		return { platform, selected, closures };
	});
	const bridges = isRuntimeProject(input)
		? []
		: prepareBridges(input, {
				platforms: selections
					.filter((selection) => selection.selected.length > 0)
					.map((selection) => selection.platform),
			});
	for (const bridge of bridges)
		assertSafeTarget(installRoot(input), bridge.path);
	assertSafeTarget(
		input.scope === "global" ? input.stateDir : installRoot(input),
		manifestPath(input),
	);
	const version = String(
		JSON.parse(readFileSync(join(input.packageRoot, "package.json"), "utf-8"))
			.version,
	);
	const expectedTargets = new Map<string, string | null>();
	const overwriteSkills =
		input.scope === "global" &&
		!input.updateOnly &&
		!input.replace &&
		!input.protectExisting;
	for (const { platform, selected } of selections) {
		for (const skill of selected) {
			const location = installationLocation(
				input,
				{ name: skill.name, platform },
				manifest,
			);
			const target = location.target;
			const existing = manifest.skills.find(
				(item) => item.name === skill.name && item.platform === platform,
			);
			const owners = manifest.skills.filter((item) =>
				skillAssetPaths(input, item).includes(target),
			);
			const checked = [
				...new Set([
					...(existing ? skillAssetPaths(input, existing) : []),
					...owners.flatMap((item) => skillAssetPaths(input, item)),
				]),
			];
			if (!checked.length) checked.push(target);
			assertSafeTarget(installRoot(input), target);
			if (!checked.includes(target) && existsSync(target))
				throw new Error(`迁移目标未被安装清单记录，已保留: ${target}`);
			if (!expectedTargets.has(target)) expectedTargets.set(target, null);
			for (const path of checked) {
				assertSafeTarget(installRoot(input), path);
				const original = existsSync(path) ? treeDigest(path) : null;
				if (
					!overwriteSkills &&
					original !== null &&
					![...(existing ? [existing] : []), ...owners].some(
						(owner) =>
							skillAssetPaths(input, owner).includes(path) &&
							(owner.digest === original ||
								owner.digest === treeDigest(path, true)),
					)
				)
					throw new Error(`目录已存在或已被修改，已保留: ${path}`);
				expectedTargets.set(
					path,
					original === null
						? null
						: `${lstatSync(path).isDirectory() ? "d" : "f"}:${original}`,
				);
			}
		}
	}
	const removed = input.replace
		? manifest.skills.filter(
				(item) =>
					!selections.some(
						(selection) =>
							selection.platform === item.platform &&
							selection.selected.some((skill) => skill.name === item.name),
					),
			)
		: [];
	const retainedTargets = new Set([
		...selections.flatMap(({ platform, selected }) =>
			selected.map(
				(skill) =>
					installationLocation(input, { name: skill.name, platform }, manifest)
						.target,
			),
		),
		...manifest.skills
			.filter((item) => !removed.includes(item))
			.flatMap((item) => skillAssetPaths(input, item)),
	]);
	const removals: FileChange[] = [];
	for (const item of removed) {
		for (const target of skillAssetPaths(input, item)) {
			if (retainedTargets.has(target)) continue;
			assertSafeTarget(installRoot(input), target);
			const original = existsSync(target) ? treeDigest(target) : null;
			if (original !== null && original !== item.digest)
				throw new Error(`Modified skill preserved: ${target}`);
			removals.push({
				target,
				expectedDigest:
					original === null
						? null
						: `${lstatSync(target).isDirectory() ? "d" : "f"}:${original}`,
			});
		}
	}
	manifest.skills = manifest.skills.filter((item) => !removed.includes(item));
	let changes: FileChange[] = prepareMcpChanges(
		input,
		sharedToolSelections(input, selections, manifest),
		bridges.map((bridge) => ({
			target: bridge.path,
			expectedContent: bridge.original,
			content: bridge.content,
		})),
	);
	changes.push(...removals);
	if (!isRuntimeProject(input))
		changes.push(
			...prepareAgents(input, manifest, {
				packageRoot: input.packageRoot,
				platforms: input.platforms,
			}),
		);
	if (input.scope === "project") {
		const target = join(input.projectDir, ".superharness", ".gitignore");
		assertSafeTarget(input.projectDir, target);
		const original = existsSync(target) ? readFileSync(target, "utf8") : null;
		const content = runtimeGitignoreContent(original);
		if (content !== original)
			changes.push({ target, expectedContent: original, content });
	}
	mkdirSync(input.stateDir, { recursive: true });
	const staging = mkdtempSync(join(input.stateDir, "install-stage-"));
	try {
		const tools = prepareTools(
			input,
			selections.flatMap(({ selected }) =>
				selected.flatMap((skill) => skill.tools ?? []),
			),
			input.packageRoot,
		);
		changes = bindMcpCommands(changes, tools.bindings);
		if (tools.bindings.length)
			manifest.tools = [
				...(manifest.tools ?? []).filter(
					(prior) => !tools.bindings.some((tool) => tool.id === prior.id),
				),
				...tools.bindings,
			];
		const stagedTargets = new Map<string, string>();
		for (const { platform, selected, closures } of selections) {
			for (const skill of selected) {
				const location = installationLocation(
					input,
					{ name: skill.name, platform },
					manifest,
				);
				const destDir = join(staging, platform);
				const stagedSkill =
					stagedTargets.get(location.target) ??
					join(destDir, basename(location.target));
				const runtime =
					location.layout === "runtime" || location.layout === "shared-runtime";
				const shared =
					location.layout === "shared" || location.layout === "shared-runtime";
				if (!stagedTargets.has(location.target)) {
					installOne(skill, {
						style:
							location.layout === "runtime" && platform === "claude-code"
								? "namespace-dir"
								: "prefixed-dir",
						destDir,
						packageRoot: input.packageRoot,
						platform,
						shared,
					});
					const skillTools = tools.bindings.filter((tool) =>
						skill.tools?.includes(tool.id),
					);
					writeToolEnvironment(
						stagedSkill,
						skillTools,
						join(input.stateDir, "runtime"),
					);
					if (!runtime)
						prepareStandaloneSkill(stagedSkill, {
							name: skill.name,
							platform,
							context: input,
							tools: skillTools,
							shared,
						});
					stagedTargets.set(location.target, stagedSkill);
				}
				const existing = manifest.skills.find(
					(item) => item.name === skill.name && item.platform === platform,
				);
				const target = location.target;
				if (existing)
					for (const legacy of skillAssetPaths(input, existing))
						if (legacy !== target)
							changes.push({
								target: legacy,
								expectedDigest: expectedTargets.get(legacy) ?? null,
							});
				const consumers = closures
					.filter((root) => root.members.includes(skill.name))
					.map((root) => root.name);
				const record = {
					name: skill.name,
					platform,
					version,
					layout: location.layout,
					digest: treeDigest(stagedSkill),
					requiredBy: [
						...new Set([...(existing?.requiredBy ?? []), ...consumers]),
					],
				};
				manifest.skills = manifest.skills.filter(
					(item) => item.name !== skill.name || item.platform !== platform,
				);
				manifest.skills.push(record);
				for (const owner of manifest.skills) {
					if (skillAssetPaths(input, owner).includes(target)) {
						owner.digest = record.digest;
						owner.version = version;
					}
				}
				changes.push({
					target,
					source: stagedSkill,
					expectedDigest: expectedTargets.get(target) ?? null,
				});
			}
		}
		const activeTools = new Set(
			manifest.skills.flatMap(
				(skill) =>
					catalog.find((item) => item.name === skill.name)?.tools ?? [],
			),
		);
		if (manifest.tools)
			manifest.tools = manifest.tools.filter((tool) =>
				activeTools.has(tool.id),
			);
		changes.push({
			target: manifestPath(input),
			content: `${JSON.stringify(manifest, null, 2)}\n`,
		});
		const entry = join(input.packageRoot, "dist", "index.js");
		if (existsSync(entry)) {
			const helper = join(input.stateDir, "bin", "superharness");
			assertSafeTarget(input.stateDir, helper);
			changes.push({
				target: helper,
				content: `#!/bin/sh\n# managed-by: superharness\nexport SUPERHARNESS_HOME=${shellQuote(input.stateDir)}\nexport SUPERHARNESS_USER_HOME=${shellQuote(input.userDir)}\n${process.env.SUPERHARNESS_E2E_HOME ? `export SUPERHARNESS_E2E_HOME=${shellQuote(process.env.SUPERHARNESS_E2E_HOME)}\n` : ""}exec ${shellQuote(process.execPath)} ${shellQuote(entry)} "$@"\n`,
				mode: 0o700,
			});
			if (input.e2eRuntime) {
				const browserHelper = join(input.stateDir, "bin", "playwright-cli");
				assertSafeTarget(input.stateDir, browserHelper);
				changes.push({
					target: browserHelper,
					content: `#!/bin/sh\n# managed-by: superharness\nexport SUPERHARNESS_HOME=${shellQuote(input.stateDir)}\nexport SUPERHARNESS_USER_HOME=${shellQuote(input.userDir)}\n${process.env.SUPERHARNESS_E2E_HOME ? `export SUPERHARNESS_E2E_HOME=${shellQuote(process.env.SUPERHARNESS_E2E_HOME)}\n` : ""}exec ${shellQuote(process.execPath)} ${shellQuote(entry)} e2e cli -- "$@"\n`,
					mode: 0o700,
				});
			}
		}
		applyFileChanges(
			[...new Map(changes.map((change) => [change.target, change])).values()],
			input,
		);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
	return manifest;
}

export function removeSelection(
	input: InstallContext & {
		skills: string[];
		platforms: readonly ToolkitPlatform[];
	},
) {
	return withInstallLock(input, () => removeUnlocked(input));
}

function removeUnlocked(
	input: InstallContext & {
		skills: string[];
		platforms: readonly ToolkitPlatform[];
	},
) {
	const manifest = readManifest(input);
	const matches = (item: { platform: ToolkitPlatform }) =>
		input.platforms.includes(item.platform);
	const selected = new Set(
		input.skills.includes("*")
			? manifest.skills.flatMap((item) => item.requiredBy)
			: input.skills,
	);
	const next = manifest.skills.map((item) =>
		matches(item)
			? {
					...item,
					requiredBy: item.requiredBy.filter((name) => !selected.has(name)),
				}
			: item,
	);
	const removed = next.filter(
		(item) => matches(item) && item.requiredBy.length === 0,
	);
	const unusedPlatforms = [
		...new Set(manifest.skills.map((item) => item.platform)),
	].filter(
		(platform) =>
			input.platforms.includes(platform) &&
			!next.some(
				(item) => item.platform === platform && item.requiredBy.length > 0,
			),
	);
	const retainedTargets = new Set(
		next
			.filter((item) => item.requiredBy.length > 0)
			.flatMap((item) => skillAssetPaths(input, item)),
	);
	const bridges = isRuntimeProject(input)
		? []
		: prepareBridges(input, {
				platforms: unusedPlatforms,
				remove: true,
			});
	for (const bridge of bridges)
		assertSafeTarget(installRoot(input), bridge.path);
	assertSafeTarget(
		input.scope === "global" ? input.stateDir : installRoot(input),
		manifestPath(input),
	);
	for (const item of removed) {
		for (const target of skillAssetPaths(input, item)) {
			if (retainedTargets.has(target)) continue;
			assertSafeTarget(installRoot(input), target);
			if (existsSync(target) && treeDigest(target) !== item.digest)
				throw new Error(`目录已被修改，已保留: ${target}`);
		}
	}
	manifest.skills = next.filter((item) => item.requiredBy.length > 0);
	const agentChanges = prepareAgents(input, manifest, {
		platforms: unusedPlatforms,
		remove: true,
	});
	applyFileChanges(
		[
			...agentChanges,
			...[...new Set(removed.flatMap((item) => skillAssetPaths(input, item)))]
				.filter((target) => !retainedTargets.has(target))
				.map((target) => ({ target })),
			...bridges.map((bridge) => ({
				target: bridge.path,
				expectedContent: bridge.original,
				content: bridge.content,
			})),
			{
				target: manifestPath(input),
				content: `${JSON.stringify(manifest, null, 2)}\n`,
			},
		],
		input,
	);
	return manifest;
}
