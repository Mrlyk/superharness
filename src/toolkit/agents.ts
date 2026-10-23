import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { resolveAgentModel } from "../platforms/agent-models.js";
import {
	adaptAgentMarkdown,
	agentTargetsPlatform,
	agentToToml,
	parseAgentMd,
} from "../platforms/agent-toml.js";
import type { ToolkitPlatform } from "./catalog.js";
import {
	type InstallContext,
	type InstallManifest,
	installRoot,
} from "./state.js";
import { type FileChange, assertSafeTarget } from "./transaction.js";

export interface InstalledAgent {
	platform: ToolkitPlatform;
	path: string;
	digest: string;
}
const digest = (value: string) =>
	createHash("sha256").update(value).digest("hex");

export function prepareAgents(
	context: InstallContext,
	manifest: InstallManifest,
	input: {
		packageRoot?: string;
		platforms: readonly ToolkitPlatform[];
		remove?: boolean;
	},
): FileChange[] {
	const changes: FileChange[] = [];
	const records = manifest.agents ?? [];
	if (input.remove) {
		for (const agent of records.filter((item) =>
			input.platforms.includes(item.platform),
		)) {
			const target = join(installRoot(context), agent.path);
			assertSafeTarget(installRoot(context), target);
			const original = existsSync(target) ? readFileSync(target, "utf8") : null;
			if (original !== null && digest(original) !== agent.digest)
				throw new Error(`Agent 已被修改，已保留: ${target}`);
			changes.push({ target, expectedContent: original });
		}
		manifest.agents = records.filter(
			(item) => !input.platforms.includes(item.platform),
		);
		return changes;
	}
	const source = join(input.packageRoot ?? "", "agents");
	if (!input.packageRoot || !existsSync(source)) return changes;
	for (const platform of input.platforms) {
		const host = platform === "claude-code" ? "claude" : platform;
		for (const file of readdirSync(source).filter((name) =>
			name.endsWith(".md"),
		)) {
			const canonical = readFileSync(join(source, file), "utf8");
			const agent = parseAgentMd(canonical);
			if (!agent || !agentTargetsPlatform(canonical, host)) continue;
			const target = join(
				installRoot(context),
				`.${host}/agents`,
				`${agent.name}.${host === "codex" ? "toml" : "md"}`,
			);
			assertSafeTarget(installRoot(context), target);
			const path = relative(installRoot(context), target);
			const previous = records.find((item) => item.path === path);
			const original = existsSync(target) ? readFileSync(target, "utf8") : null;
			const content =
				host === "codex"
					? agentToToml(agent, resolveAgentModel(host, agent.name))
					: adaptAgentMarkdown(canonical, host);
			if (
				original !== null &&
				original !== content &&
				(!previous || previous.digest !== digest(original))
			)
				throw new Error(`Agent 文件冲突，已保留: ${target}`);
			changes.push({ target, content, expectedContent: original });
			const record = { platform, path, digest: digest(content) };
			if (previous) Object.assign(previous, record);
			else records.push(record);
		}
	}
	manifest.agents = records;
	return changes;
}
