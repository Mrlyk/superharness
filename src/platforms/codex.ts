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
import { resolveAgentModel } from "./agent-models.js";
import {
	agentTargetsPlatform,
	agentToToml,
	parseAgentMd,
} from "./agent-toml.js";
import { installSharedPlatformSkills } from "./shared-skill-install.js";
import { removeLegacyAgentFiles } from "./shared.js";

function codexHookCommand(file: string): string {
	return `node "$(git rev-parse --show-toplevel)/.codex/hooks/${file}"`;
}

const LEGACY_RELATIVE_HOOK_COMMANDS = new Set(
	[
		"session-start.js",
		"pre-tool-use.js",
		"subagent-start.js",
		"subagent-stop.js",
		"user-prompt-submit.js",
	].map((file) => `node .codex/hooks/${file}`),
);

export function setupCodex(
	projectDir: string,
	packageRoot: string,
	installSkillAssets = true,
): void {
	// 1. 复制 skill 到官方仓库级发现路径 .agents/skills/（带 superharness- 前缀）
	const count = installSkillAssets
		? installSharedPlatformSkills(projectDir, packageRoot, "codex")
		: 0;
	if (installSkillAssets)
		logSuccess(
			`Codex: 已复制 ${count} 个 skill 到 .agents/skills/（superharness- 前缀）`,
		);

	// 2. 转换 agent md 为 Codex 官方 TOML（.codex/agents/，裸名）
	const agentCount = installCodexAgents(projectDir, packageRoot);
	if (agentCount > 0) {
		logSuccess(`Codex: 已转换 ${agentCount} 个 agent 到 .codex/agents/`);
	}

	// 3. 先清理 hooks.json 中的托管旧命令，再复制/删除 hook 脚本——
	// 清理后仍引用废弃脚本的只剩用户链式命令，据此决定脚本文件去留
	const hooksJsonPath = join(projectDir, ".codex", "hooks.json");
	normalizeLegacyHookConfig(hooksJsonPath);
	const hooksCopied = copySelectedHookScripts(
		packageRoot,
		join(projectDir, ".codex", "hooks"),
		{
			hookFiles: ["session-start.js", "user-prompt-submit.js"],
			referencingConfigs: [hooksJsonPath],
		},
	);
	if (hooksCopied > 0) {
		logSuccess(`Codex: 已复制 ${hooksCopied} 个 hook 到 .codex/hooks/`);
	} else {
		logWarn("Codex: hook 脚本未找到 (需要先 npm run build)");
	}

	// 4. 写 .codex/hooks.json，安装轻量事件桥。
	// codex 严格校验 hooks.json：顶层只允许 hooks 字段（官方 schema），
	// 带 version 会整个解析失败（unknown field `version`），故第三参传 false，
	// 并在下方清理旧版本 superharness 写入的 version 字段
	mergeHookConfig(
		hooksJsonPath,
		{
			SessionStart: [
				{
					matcher: "startup|resume|clear|compact",
					hooks: [
						{
							type: "command",
							command: codexHookCommand("session-start.js"),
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
							command: codexHookCommand("user-prompt-submit.js"),
							timeout: 10,
						},
					],
				},
			],
		},
		false,
	);
	logSuccess("Codex: 已创建 Runtime Event Bridge");

	// 5. Codex 首次加载仓库 Hook 时需要用户审查并信任。
	logWarn("Codex: 首次使用请在 codex 内运行 /hooks 审查并信任本仓库的 hooks");
	// additionalContext 对话可见性需信任后交互式确认；headless 未信任场景下 hook 触发但注入不可见
	// （2026-07-06 codex-cli 0.142.5 实测）
}

// 合并器按完整 command 判定所有权。迁移到 git-root 命令前，先移除旧的
// 精确相对路径命令，防止同一事件被注册两次；链式或用户命令保持原样。
// 同时清理旧版本写入且会让 Codex 拒绝整个配置的 version 字段。
function normalizeLegacyHookConfig(hooksJsonPath: string): void {
	if (!existsSync(hooksJsonPath)) return;
	removeHookCommands(
		hooksJsonPath,
		new Set([
			...LEGACY_RELATIVE_HOOK_COMMANDS,
			`${codexHookCommand("telemetry-stop.js")} --platform codex`,
			"node .codex/hooks/telemetry-stop.js --platform codex",
			codexHookCommand("pre-tool-use.js"),
			codexHookCommand("subagent-start.js"),
			codexHookCommand("subagent-stop.js"),
			codexHookCommand("tool-observe.js"),
			codexHookCommand("completion-guard.js"),
		]),
	);
	try {
		const config = JSON.parse(readFileSync(hooksJsonPath, "utf-8")) as {
			version?: unknown;
		};
		if ("version" in config) {
			config.version = undefined;
			writeFileSync(hooksJsonPath, `${JSON.stringify(config, null, 2)}\n`);
		}
	} catch {
		// 解析失败交给 mergeHookConfig 的既有兜底（重建新文件）
	}
}

/** 将包内 agents/*.md 转换为 Codex agent TOML 写入 .codex/agents/，返回成功数量。 */
function installCodexAgents(projectDir: string, packageRoot: string): number {
	const agentsSrc = join(packageRoot, "agents");
	if (!existsSync(agentsSrc)) return 0;
	const agentsDir = join(projectDir, ".codex", "agents");
	mkdirSync(agentsDir, { recursive: true });
	removeLegacyAgentFiles(agentsDir, ".toml");
	let count = 0;
	for (const file of readdirSync(agentsSrc).filter((f) => f.endsWith(".md"))) {
		const content = readFileSync(join(agentsSrc, file), "utf-8");
		if (!agentTargetsPlatform(content, "codex")) continue;
		const parsed = parseAgentMd(content);
		if (!parsed) {
			logWarn(`Codex: agent 文件解析失败，跳过 ${file}`);
			continue;
		}
		writeFileSync(
			join(agentsDir, `${parsed.name}.toml`),
			agentToToml(parsed, resolveAgentModel("codex", parsed.name)),
		);
		count++;
	}
	return count;
}
