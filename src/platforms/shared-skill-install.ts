import { installSelection } from "../toolkit/install.js";
import { defaultContext } from "../toolkit/state.js";

export function installSharedPlatformSkills(
	projectDir: string,
	packageRoot: string,
	platform: "codex" | "qoder",
): number {
	const manifest = installSelection({
		...defaultContext("project"),
		projectDir,
		packageRoot,
		runtime: true,
		platforms: [platform],
		skills: ["*"],
	});
	return manifest.skills.filter((skill) => skill.platform === platform).length;
}
