import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface PlatformPackageOptions {
	withAgent?: boolean;
}

export function createPlatformPackage(
	root: string,
	options: PlatformPackageOptions = {},
): string {
	const skillDir = join(root, "skills", "implement", "go");
	const hooksDir = join(root, "dist", "hooks");
	mkdirSync(skillDir, { recursive: true });
	mkdirSync(hooksDir, { recursive: true });
	writeFileSync(
		join(skillDir, "SKILL.md"),
		"---\nname: go\ndescription: fixture\n---\nfixture\n",
	);
	for (const hook of [
		"session-start.js",
		"user-prompt-submit.js",
		"qoder-user-prompt-submit.js",
		"telemetry-stop.js",
	]) {
		writeFileSync(
			join(hooksDir, hook),
			`console.log(${JSON.stringify(hook)});\n`,
		);
	}
	if (options.withAgent) {
		const agentsDir = join(root, "agents");
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(
			join(agentsDir, "check.md"),
			"---\nname: check\ndescription: fixture agent\n---\n# Check\n",
		);
	}
	return root;
}
