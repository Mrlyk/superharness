import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanupOrphanFlatSkills, copyHookScripts } from "../utils/fs.js";
import { mergeCursorHookConfig, removeHookCommands } from "../utils/hooks.js";
import { logSuccess } from "../utils/log.js";
import { adaptAgentMarkdown, agentTargetsPlatform } from "./agent-toml.js";
import { removeLegacyAgentFiles } from "./shared.js";
import { installSkills } from "./skill-install.js";

export function setupCursor(
	projectDir: string,
	packageRoot: string,
	installSkillAssets = true,
): void {
	const skillsDir = join(projectDir, ".cursor", "skills");
	const commandsDir = join(projectDir, ".cursor", "commands");
	const agentsDir = join(projectDir, ".cursor", "agents");

	// 1. 复制 skill（prefixed-dir：.cursor/skills/superharness-<name>/ 目录式安装，
	// scripts/references 等子目录随源完整保留）；旧版平铺装置（.cursor/commands/superharness-*.md）
	// 整体废弃：空清单 = 全部托管平铺文件按孤儿清理；用户自建文件不动
	if (installSkillAssets)
		cleanupOrphanFlatSkills(commandsDir, "superharness", []);
	const count = installSkills({
		enabled: installSkillAssets,
		style: "prefixed-dir",
		destDir: skillsDir,
		packageRoot,
		platform: "cursor",
	});
	if (installSkillAssets)
		logSuccess(`Cursor: 已复制 ${count} 个 skill 到 .cursor/skills/`);

	// 2. 复制 agent（先清理已废弃的托管 agent，用户自建文件不动）
	const agentsSrc = join(packageRoot, "agents");
	if (existsSync(agentsSrc)) {
		removeLegacyAgentFiles(agentsDir);
		mkdirSync(agentsDir, { recursive: true });
		for (const file of readdirSync(agentsSrc)) {
			if (file === "learn-summarizer.md") continue;
			const content = readFileSync(join(agentsSrc, file), "utf-8");
			if (!agentTargetsPlatform(content, "cursor")) continue;
			writeFileSync(
				join(agentsDir, file),
				adaptAgentMarkdown(content, "cursor"),
			);
		}
		logSuccess("Cursor: 已复制 agent 到 .cursor/agents/");
	}

	// 3. 先清理 hooks.json 中的托管旧命令，再复制/删除 hook 脚本——
	// 清理后仍引用废弃脚本的只剩用户链式命令，据此决定脚本文件去留
	const hooksPath = join(projectDir, ".cursor", "hooks.json");
	removeHookCommands(
		hooksPath,
		new Set([
			"node .cursor/hooks/pre-tool-use.js",
			"node .cursor/hooks/subagent-stop.js",
			// 旧版嵌套结构装置的托管命令，升级时清除后由扁平条目替换
			"node .cursor/hooks/session-start.js",
			"node .cursor/hooks/user-prompt-submit.js",
		]),
	);
	copyHookScripts(packageRoot, join(projectDir, ".cursor", "hooks"), {
		referencingConfigs: [hooksPath],
	});

	// 4. 创建 hooks.json（Cursor 原生扁平 schema）
	mergeCursorHookConfig(hooksPath, {
		sessionStart: [
			{ command: "node .cursor/hooks/session-start.js", timeout: 10 },
		],
		beforeSubmitPrompt: [
			{ command: "node .cursor/hooks/user-prompt-submit.js", timeout: 10 },
		],
	});
	logSuccess("Cursor: 已创建 hooks.json (sessionStart + beforeSubmitPrompt)");
}
