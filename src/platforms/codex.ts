import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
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
import { removeLegacyAgentFiles } from "./shared.js";
import { installSkills } from "./skill-install.js";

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

export function setupCodex(projectDir: string, packageRoot: string): void {
	// 1. 复制 skill 到官方仓库级发现路径 .agents/skills/（带 superharness- 前缀）
	const count = installSkills({
		style: "prefixed-dir",
		destDir: join(projectDir, ".agents", "skills"),
		packageRoot,
		platform: "codex",
	});
	logSuccess(
		`Codex: 已复制 ${count} 个 skill 到 .agents/skills/（superharness- 前缀）`,
	);

	// 1b. 清理旧安装路径
	cleanupLegacyCodexSkills(projectDir);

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
			hookFiles: [
				"session-start.js",
				"user-prompt-submit.js",
				"telemetry-stop.js",
			],
			referencingConfigs: [hooksJsonPath],
		},
	);
	if (hooksCopied > 0) {
		logSuccess(`Codex: 已复制 ${hooksCopied} 个 hook 到 .codex/hooks/`);
	} else {
		logWarn("Codex: hook 脚本未找到 (需要先 npm run build)");
	}

	// 4. 写 .codex/hooks.json。状态转换由父线程显式调用 task transition。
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
			Stop: [
				{
					hooks: [
						{
							type: "command",
							command: `${codexHookCommand("telemetry-stop.js")} --platform codex`,
							timeout: 10,
						},
					],
				},
			],
		},
		false,
	);
	logSuccess(
		"Codex: 已创建 hooks.json (SessionStart + UserPromptSubmit + Stop)",
	);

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
			codexHookCommand("pre-tool-use.js"),
			codexHookCommand("subagent-start.js"),
			codexHookCommand("subagent-stop.js"),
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

// 旧安装路径 .codex/skills/ 下的 superharness- 前缀目录是托管产物，自动清理；
// 非前缀内容（用户自建）保留，目录清空后整体删除。
function cleanupLegacyCodexSkills(projectDir: string): void {
	const legacyDir = join(projectDir, ".codex", "skills");
	if (!existsSync(legacyDir)) return;
	let removed = 0;
	for (const entry of readdirSync(legacyDir)) {
		if (!entry.startsWith("superharness-")) continue;
		rmSync(join(legacyDir, entry), { recursive: true, force: true });
		removed++;
	}
	if (readdirSync(legacyDir).length === 0) {
		rmSync(legacyDir, { recursive: true, force: true });
	}
	// 只有实际删除过托管目录才宣称清理过；目录里只有用户内容时保持沉默
	if (removed > 0) {
		logSuccess("Codex: 已清理旧安装路径 .codex/skills/ 中的托管 skill");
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
