import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { helperCommand, shellQuote } from "./bridge.js";
import type { ToolkitPlatform } from "./catalog.js";
import { type InstallContext, installRoot, skillDirectory } from "./state.js";
import type { ToolBinding } from "./tool-packages.js";

export function prepareStandaloneSkill(
	directory: string,
	input: {
		name: string;
		platform: ToolkitPlatform;
		context: InstallContext;
		tools?: ToolBinding[];
		shared?: boolean;
		toolsDirectory?: string;
	},
): void {
	const path = join(directory, "SKILL.md");
	const content = readFileSync(path, "utf-8");
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
	if (!match) throw new Error(`缺少技能元数据: ${path}`);
	const meta = parse(match[1]) as Record<string, unknown>;
	const helper = helperCommand(input.context);
	const authorization =
		"Discovery and loading do not grant action authority. Reuse the user's settled scope and authorization for required sub-capabilities of an explicitly requested composite capability; do not re-confirm each necessary step. Ask only about material unresolved decisions, pause only dependent actions, and continue after the answer. Additional publication, deployment, or unrelated writes require their own authorization; preserve explicit safety checks.\n";
	const toolEnvironment = input.tools?.length
		? `CLI dependencies are reused or installed globally by the installer script. If a CLI is absent from PATH, source \`. ${shellQuote(join(input.toolsDirectory ?? join(input.shared ? join(installRoot(input.context), ".agents/skills") : skillDirectory(input.context, input.platform), `superharness-${input.name}`), "tools.env"))}\` in the same shell. This adds the detected CLI and Node paths. ${input.tools
				.map((tool) => tool.authorization ?? "")
				.filter(Boolean)
				.join(" ")}\n`
		: "";
	const setup = `\n<standalone-install>\n${authorization}${toolEnvironment}This capability works without superharness init or Runtime hooks. The installed CLI is available through \`${helper}\`; use this path if superharness is absent from PATH. Add its bin directory to PATH when running scripts that invoke the CLI. Create capability output directories only when needed.\n</standalone-install>\n\n`;
	writeFileSync(
		path,
		`---\n${stringify(meta).trimEnd()}\n---\n${setup}${content.slice(match[0].length)}`,
	);
	if (
		(input.platform === "codex" || input.shared) &&
		meta["disable-model-invocation"] === true
	) {
		const agentsDir = join(directory, "agents");
		const agentPath = join(agentsDir, "openai.yaml");
		const agent = existsSync(agentPath)
			? (parse(readFileSync(agentPath, "utf-8")) as Record<string, unknown>)
			: {};
		agent.policy = {
			...(agent.policy as object),
			allow_implicit_invocation: false,
		};
		mkdirSync(agentsDir, { recursive: true });
		writeFileSync(agentPath, stringify(agent));
	}
}
