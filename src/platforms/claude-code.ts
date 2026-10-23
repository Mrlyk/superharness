import {
	cpSync,
	existsSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { copySelectedHookScripts } from "../utils/fs.js";
import { mergeHookConfig, removeHookCommands } from "../utils/hooks.js";
import { logSuccess, logWarn } from "../utils/log.js";
import { adaptAgentMarkdown, agentTargetsPlatform } from "./agent-toml.js";
import { removeLegacyAgentFiles } from "./shared.js";
import { installSkills } from "./skill-install.js";

function claudeHookCommand(file: string): string {
	return `node "\${CLAUDE_PROJECT_DIR}/.claude/hooks/${file}"`;
}

const LEGACY_CLAUDE_HOOK_COMMANDS = new Set(
	[
		"session-start.js",
		"pre-tool-use.js",
		"subagent-start.js",
		"subagent-stop.js",
		"user-prompt-submit.js",
	].map((file) => `node .claude/hooks/${file}`),
);

export function setupClaudeCode(
	projectDir: string,
	packageRoot: string,
	installSkillAssets = true,
): void {
	const claudeDir = join(projectDir, ".claude");
	const commandsDir = join(claudeDir, "commands", "superharness");
	const agentsDir = join(claudeDir, "agents");
	const hooksDir = join(claudeDir, "hooks");

	// 1. 复制 skill。superharness 命名空间目录整体由我们托管，先清空重建，
	// 保证包里已删除的 skill（孤儿目录）在用户项目里也随之消失。
	const count = installSkills({
		enabled: installSkillAssets,
		style: "namespace-dir",
		destDir: commandsDir,
		packageRoot,
		platform: "claude-code",
	});
	if (installSkillAssets)
		logSuccess(
			`Claude Code: 已复制 ${count} 个 skill 到 .claude/commands/superharness/`,
		);

	// 2. 复制 agent（先清理已废弃的托管 agent，用户自建文件不动）
	const agentsSrc = join(packageRoot, "agents");
	if (existsSync(agentsSrc)) {
		removeLegacyAgentFiles(agentsDir);
		cpSync(agentsSrc, agentsDir, { recursive: true });
		for (const file of readdirSync(agentsSrc).filter((entry) =>
			entry.endsWith(".md"),
		)) {
			const path = join(agentsDir, file);
			const content = readFileSync(path, "utf-8");
			// cpSync 已整目录复制，声明了其他平台的 agent 在此移除
			if (!agentTargetsPlatform(content, "claude")) {
				rmSync(path, { force: true });
				continue;
			}
			const cleaned = adaptAgentMarkdown(content, "claude");
			if (cleaned !== content) writeFileSync(path, cleaned);
		}
		logSuccess("Claude Code: 已复制 agent 到 .claude/agents/");
	}

	// 3. 先清理 settings.json 中的托管旧命令，再复制/删除 hook 脚本——
	// 清理后仍引用废弃脚本的只剩用户链式命令，据此决定脚本文件去留
	const settingsPath = join(projectDir, ".claude", "settings.json");
	removeHookCommands(
		settingsPath,
		new Set([
			...LEGACY_CLAUDE_HOOK_COMMANDS,
			`${claudeHookCommand("telemetry-stop.js")} --platform claude-code`,
			"node .claude/hooks/telemetry-stop.js --platform claude-code",
			claudeHookCommand("pre-tool-use.js"),
			claudeHookCommand("subagent-start.js"),
			claudeHookCommand("subagent-stop.js"),
			claudeHookCommand("tool-observe.js"),
			claudeHookCommand("completion-guard.js"),
			`${claudeHookCommand("skill-invocation.js")} --platform claude-code`,
		]),
	);
	const hooksCopied = copySelectedHookScripts(packageRoot, hooksDir, {
		hookFiles: ["session-start.js", "user-prompt-submit.js"],
		referencingConfigs: [settingsPath],
	});
	if (hooksCopied > 0) {
		logSuccess(`Claude Code: 已复制 ${hooksCopied} 个 hook 到 .claude/hooks/`);
	} else {
		logWarn("Claude Code: hook 脚本未找到 (需要先 npm run build)");
	}

	// 4. 合并 settings.json
	mergeHookConfig(settingsPath, {
		SessionStart: [
			{
				matcher: "startup|resume|clear|compact",
				hooks: [
					{
						type: "command",
						command: claudeHookCommand("session-start.js"),
						timeout: 10,
					},
				],
			},
		],
		UserPromptSubmit: [
			{
				hooks: [
					{
						type: "command",
						command: claudeHookCommand("user-prompt-submit.js"),
						timeout: 10,
					},
				],
			},
		],
	});
	logSuccess("Claude Code: 已合并 Runtime Event Bridge");
}
