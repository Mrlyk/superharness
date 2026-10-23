import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface PlatformPackageOptions {
	withAgent?: boolean;
}

export function createPlatformPackage(
	root: string,
	options: PlatformPackageOptions = {},
): string {
	mkdirSync(root, { recursive: true });
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({ version: "4.0.0" }),
	);
	const skillDir = join(root, "skills", "implement", "fixture-skill");
	const hooksDir = join(root, "dist", "hooks");
	mkdirSync(skillDir, { recursive: true });
	mkdirSync(hooksDir, { recursive: true });
	writeFileSync(
		join(skillDir, "SKILL.md"),
		"---\nname: fixture-skill\ndescription: fixture\n---\nfixture\n",
	);
	for (const hook of [
		"session-start.js",
		"user-prompt-submit.js",
		"qoder-user-prompt-submit.js",
		"telemetry-stop.js",
		"skill-invocation.js",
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
