import { isSharedSkillPlatform } from "../utils/shared-skills.js";
import type { ToolkitPlatform } from "./catalog.js";
import { isRuntimeProject } from "./runtime-layout.js";
import {
	type InstallContext,
	type InstallManifest,
	type InstalledSkill,
	skillAssetPaths,
} from "./state.js";

export function installationLocation(
	context: InstallContext,
	skill: { name: string; platform: ToolkitPlatform },
	manifest: InstallManifest,
) {
	const existing = manifest.skills.find(
		(item) => item.name === skill.name && item.platform === skill.platform,
	);
	let layout: InstalledSkill["layout"] =
		isRuntimeProject(context) &&
		existing?.layout !== "native" &&
		existing?.layout !== "shared"
			? "runtime"
			: "native";
	if (isSharedSkillPlatform(skill.platform)) {
		const standalone = manifest.skills.some(
			(item) =>
				item.name === skill.name &&
				isSharedSkillPlatform(item.platform) &&
				item.layout === "native",
		);
		const shared = manifest.skills.find(
			(item) =>
				item.name === skill.name &&
				(item.layout === "shared" || item.layout === "shared-runtime"),
		);
		layout =
			shared?.layout ??
			(!standalone && layout === "runtime" ? "shared-runtime" : "shared");
	}
	return { layout, target: skillAssetPaths(context, { ...skill, layout })[0] };
}

export function sharedToolSelections(
	context: InstallContext,
	selections: {
		platform: ToolkitPlatform;
		selected: { name: string; tools?: string[] }[];
	}[],
	manifest: InstallManifest,
) {
	const tools = new Map<ToolkitPlatform, Set<string>>();
	for (const { platform, selected } of selections) {
		for (const skill of selected) {
			const target = installationLocation(
				context,
				{ name: skill.name, platform },
				manifest,
			).target;
			const hosts = new Set([
				platform,
				...manifest.skills
					.filter((item) => skillAssetPaths(context, item).includes(target))
					.map((item) => item.platform),
			]);
			for (const host of hosts) {
				const values = tools.get(host) ?? new Set<string>();
				for (const id of skill.tools ?? []) values.add(id);
				tools.set(host, values);
			}
		}
	}
	return [...tools].map(([platform, values]) => ({
		platform,
		tools: [...values],
	}));
}
