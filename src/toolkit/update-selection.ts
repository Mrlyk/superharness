import { existsSync } from "node:fs";
import {
	RUNTIME_PLATFORMS,
	type ToolkitPlatform,
	capabilityCatalog,
} from "./catalog.js";
import { installSelectionWithTools } from "./e2e-tools.js";
import { type InstallContext, readManifest, skillAssetPaths } from "./state.js";

export async function updateInstalledSkills(
	context: InstallContext,
	options: {
		packageRoot: string;
		names?: string[];
		platforms?: readonly ToolkitPlatform[];
	},
) {
	const manifest = readManifest(context);
	const available = new Set(
		capabilityCatalog(options.packageRoot).map((skill) => skill.name),
	);
	const platforms = options.platforms?.length
		? options.platforms
		: RUNTIME_PLATFORMS;
	const selected = manifest.skills.filter(
		(item) =>
			platforms.includes(item.platform) &&
			available.has(item.name) &&
			skillAssetPaths(context, item).some(existsSync) &&
			(!options.names?.length ||
				options.names.some(
					(name) => name === item.name || item.requiredBy.includes(name),
				)),
	);
	const skills = [...new Set(selected.map((item) => item.name))];

	if (skills.length)
		await installSelectionWithTools({
			...context,
			packageRoot: options.packageRoot,
			platforms: [...new Set(selected.map((item) => item.platform))],
			skills,
			updateOnly: true,
		});

	return readManifest(context);
}
