import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { copySelectedHookScripts } from "../utils/fs.js";
import { mergeHookConfig, removeHookCommands } from "../utils/hooks.js";
import { logSuccess, logWarn } from "../utils/log.js";
import {
	adaptAgentMarkdown,
	agentTargetsPlatform,
	parseAgentMd,
} from "./agent-toml.js";
import { removeLegacyAgentFiles } from "./shared.js";
import { installSkills } from "./skill-install.js";

export function setupQoder(projectDir: string, packageRoot: string): void {
	// 复制 skill 到 .qoder/skills/（带 superharness- 前缀）
	const count = installSkills({
		style: "prefixed-dir",
		destDir: join(projectDir, ".qoder", "skills"),
		packageRoot,
		platform: "qoder",
	});
	logSuccess(
		`Qoder: 已复制 ${count} 个 skill 到 .qoder/skills/（superharness- 前缀）`,
	);

	const agentCount = installQoderAgents(projectDir, packageRoot);
	if (agentCount > 0) {
		logSuccess(`Qoder: 已复制 ${agentCount} 个 agent 到 .qoder/agents/`);
	}

	// 先清理 settings.json 中的托管旧命令，再复制/删除 hook 脚本——
	// 清理后仍引用废弃脚本的只剩用户链式命令，据此决定脚本文件去留
	const settingsPath = join(projectDir, ".qoder", "settings.json");
	removeHookCommands(
		settingsPath,
		new Set([
			"node .qoder/hooks/pre-tool-use.js",
			"node .qoder/hooks/subagent-stop.js",
		]),
	);
	const hooksCopied = copySelectedHookScripts(
		packageRoot,
		join(projectDir, ".qoder", "hooks"),
		{
			hookFiles: ["qoder-user-prompt-submit.js", "telemetry-stop.js"],
			referencingConfigs: [settingsPath],
		},
	);
	if (hooksCopied > 0) {
		logSuccess(`Qoder: 已复制 ${hooksCopied} 个 hook 到 .qoder/hooks/`);
	} else {
		logWarn("Qoder: hook 脚本未找到 (需要先 npm run build)");
	}
	mergeHookConfig(settingsPath, {
		UserPromptSubmit: [
			{
				hooks: [
					{
						type: "command",
						command: "node .qoder/hooks/qoder-user-prompt-submit.js",
					},
				],
			},
		],
		Stop: [
			{
				hooks: [
					{
						type: "command",
						command: "node .qoder/hooks/telemetry-stop.js --platform qoder",
					},
				],
			},
		],
	});
	logSuccess("Qoder: 已创建 settings.json (UserPromptSubmit + Stop)");
	logWarn(
		"Qoder: 使用 UserPromptSubmit 实现 session-start 等价注入，并按 session_id 防重复注入",
	);
	logWarn(
		"Qoder: skills 目录改为 superharness- 前缀命名，旧的无前缀 skill 目录可手动删除",
	);
}

/** 将包内 agents/*.md 按 Qoder 官方 markdown 格式写入 .qoder/agents/，返回成功数量。 */
function installQoderAgents(projectDir: string, packageRoot: string): number {
	const agentsSrc = join(packageRoot, "agents");
	if (!existsSync(agentsSrc)) return 0;
	const agentsDir = join(projectDir, ".qoder", "agents");
	mkdirSync(agentsDir, { recursive: true });
	removeLegacyAgentFiles(agentsDir, ".md");
	let count = 0;
	for (const file of readdirSync(agentsSrc).filter((f) => f.endsWith(".md"))) {
		const content = readFileSync(join(agentsSrc, file), "utf-8");
		if (!agentTargetsPlatform(content, "qoder")) continue;
		const parsed = parseAgentMd(content);
		if (!parsed) {
			logWarn(`Qoder: agent 文件解析失败，跳过 ${file}`);
			continue;
		}
		const destFile = join(agentsDir, `${parsed.name}.md`);
		if (!canReplaceQoderAgent(destFile, parsed.description)) continue;
		writeFileSync(destFile, adaptAgentMarkdown(content, "qoder"));
		count++;
	}
	return count;
}

/** 新文件可写；既有文件仅在描述仍匹配 canonical agent 时视为托管产物。 */
function canReplaceQoderAgent(
	destFile: string,
	canonicalDescription: string,
): boolean {
	if (!existsSync(destFile)) return true;
	const installed = parseAgentMd(readFileSync(destFile, "utf-8"));
	return installed?.description === canonicalDescription;
}
