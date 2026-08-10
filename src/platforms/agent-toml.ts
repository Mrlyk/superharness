// agent md（YAML frontmatter + Markdown 正文）到 Codex 官方 agent TOML 的转换。
// Codex subagent 定义为独立 TOML 文件，必填 name/description/developer_instructions，
// 参考 https://developers.openai.com/codex/subagents

import {
	type AgentModelConfig,
	type AgentPlatform,
	resolveAgentModel,
} from "./agent-models.js";

export interface AgentDef {
	name: string;
	description: string;
	body: string;
}

/** 解析 agent md 的平台无关字段。缺 name 或无 frontmatter 返回 null。 */
export function parseAgentMd(content: string): AgentDef | null {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return null;
	const [, frontmatter, body] = match;
	const name = extractField(frontmatter, "name");
	if (!name) return null;
	const description = extractField(frontmatter, "description") ?? "";
	return {
		name,
		description,
		body: body.trim(),
	};
}

function extractField(frontmatter: string, key: string): string | null {
	const line = frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
	if (!line) return null;
	const value = line[1].trim();
	// frontmatter 值可能带双引号包裹（现有 agent 的 description 均如此）
	if (value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1);
	}
	return value;
}

/** 序列化为 Codex agent TOML。存在模型配置时显式输出，否则跟随主会话默认。 */
export function agentToToml(agent: AgentDef, model?: AgentModelConfig): string {
	// JSON 字符串转义是 TOML basic string 的兼容子集
	const name = JSON.stringify(agent.name);
	const description = JSON.stringify(agent.description);
	const instructions = escapeMultiline(agent.body);
	const lines = [`name = ${name}`, `description = ${description}`];
	if (model?.model) {
		lines.push(`model = ${JSON.stringify(model.model)}`);
	}
	if (model?.effort) {
		lines.push(`model_reasoning_effort = ${JSON.stringify(model.effort)}`);
	}
	lines.push(`developer_instructions = """\n${instructions}\n"""`);
	return `${lines.join("\n")}\n`;
}

/** 按 frontmatter platforms 声明判断 agent 是否分发到目标平台；未声明或无法解析视为全平台。 */
export function agentTargetsPlatform(
	content: string,
	platform: AgentPlatform,
): boolean {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return true;
	const declared = extractField(match[1], "platforms");
	if (!declared) return true;
	return declared
		.split(",")
		.map((entry) => entry.trim())
		.includes(platform);
}

const ALL_PLATFORM_KEYS =
	/^(model|effort|background|platforms|claude_model_env|codex_model|codex_model_env|codex_reasoning_effort|qoder_model|qoder_model_env):.*\r?\n?/gm;

function rebuildAgent(frontmatter: string, body: string): string {
	return `---\n${frontmatter.trimEnd()}\n---\n${body}`;
}

/** 为 Markdown agent 安装产物注入平台模型配置，并清理旧版平台字段。 */
export function adaptAgentMarkdown(
	content: string,
	platform: Exclude<AgentPlatform, "codex">,
): string {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return content;
	const [, frontmatter, body] = match;
	const name = extractField(frontmatter, "name");
	const background = extractField(frontmatter, "background");
	const model = name ? resolveAgentModel(platform, name) : undefined;
	let cleaned = frontmatter.replace(ALL_PLATFORM_KEYS, "").trimEnd();
	if (platform === "claude" && background) {
		cleaned += `\nbackground: ${background}`;
	}
	if (model) {
		const modelValue =
			platform === "qoder" ? JSON.stringify(model.model) : model.model;
		cleaned += `\nmodel: ${modelValue}`;
	}
	if (model?.effort) cleaned += `\neffort: ${model.effort}`;
	return rebuildAgent(cleaned, body);
}

// multiline basic string 内反斜杠仍是转义前导符，须先转义；
// 引号逐个转义为 \"，彻底避免连续引号与闭定界符 """ 的边界问题
function escapeMultiline(body: string): string {
	return body.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
