import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { RUNTIME_PLATFORMS, type ToolkitPlatform } from "./catalog.js";
import {
	type InstallContext,
	type InstallManifest,
	type InstalledSkill,
	treeDigest,
} from "./state.js";

export function isRuntimeProject(context: InstallContext): boolean {
	return (
		context.scope === "project" &&
		(context.runtime ??
			(existsSync(join(context.projectDir, ".superharness/config.yaml")) &&
				[
					".codex/hooks/session-start.js",
					".claude/hooks/session-start.js",
					".qoder/hooks/qoder-user-prompt-submit.js",
					".cursor/hooks/session-start.js",
				].some((path) => existsSync(join(context.projectDir, path)))))
	);
}
export function runtimeSkillDirectory(
	context: InstallContext,
	platform: ToolkitPlatform,
): string {
	if (platform === "codex") return join(context.projectDir, ".agents/skills");
	if (platform === "claude-code")
		return join(context.projectDir, ".claude/commands/superharness");
	return join(context.projectDir, `.${platform}/skills`);
}
export function installedDirectoryName(
	skill: Pick<InstalledSkill, "name" | "platform" | "layout">,
): string {
	return skill.layout === "runtime" && skill.platform === "claude-code"
		? skill.name
		: `superharness-${skill.name}`;
}

/** Legacy Runtime installations predate skills.json. Recover only existing managed directories. */
export function discoverRuntimeSkills(
	context: InstallContext,
	manifest: InstallManifest,
): InstallManifest {
	if (
		context.scope !== "project" ||
		!existsSync(join(context.projectDir, ".superharness/config.yaml"))
	)
		return manifest;
	for (const platform of RUNTIME_PLATFORMS) {
		const locations: { directory: string; layout: InstalledSkill["layout"] }[] =
			[
				{
					directory: runtimeSkillDirectory(context, platform),
					layout: "runtime",
				},
			];
		if (platform === "codex")
			locations.push({
				directory: join(context.projectDir, ".codex/skills"),
				layout: "legacy-codex",
			});
		if (platform === "cursor")
			locations.push({
				directory: join(context.projectDir, ".cursor/commands"),
				layout: "legacy-cursor-flat",
			});
		for (const location of locations)
			discoverLocation(manifest, platform, location);
	}
	return manifest;
}

function discoverLocation(
	manifest: InstallManifest,
	platform: ToolkitPlatform,
	location: { directory: string; layout: InstalledSkill["layout"] },
) {
	if (!existsSync(location.directory)) return;
	for (const entry of readdirSync(location.directory)) {
		const flat = location.layout === "legacy-cursor-flat";
		const bare = flat ? entry.replace(/\.md$/, "") : entry;
		const name =
			platform === "claude-code"
				? bare
				: bare.startsWith("superharness-")
					? bare.slice(13)
					: "";
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name === "using-superharness")
			continue;
		if (
			manifest.skills.some(
				(skill) =>
					skill.name === name &&
					(skill.platform === platform ||
						(platform === "codex" &&
							(skill.layout === "shared" ||
								skill.layout === "shared-runtime"))),
			)
		)
			continue;
		const path = join(location.directory, entry);
		const stat = lstatSync(path);
		if (
			flat
				? !entry.endsWith(".md") || !stat.isFile()
				: !stat.isDirectory() || !existsSync(join(path, "SKILL.md"))
		)
			continue;
		manifest.skills.push({
			name,
			platform,
			version: "legacy",
			digest: treeDigest(path),
			requiredBy: [name],
			layout: location.layout,
		});
	}
}
