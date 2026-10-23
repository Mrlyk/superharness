export type AgentPlatform = "claude" | "codex" | "cursor" | "qoder";

export interface AgentModelConfig {
	model: string;
	effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

interface AgentModelDefinition {
	model?: string;
	effort?: AgentModelConfig["effort"];
	modelEnv?: string;
}

type PlatformModels = Partial<Record<AgentPlatform, AgentModelDefinition>>;

/**
 * 安装期 agent 模型映射。升级模型或调整平台 tier 时只修改此处，
 * agents/*.md 保持平台无关。
 */
export const AGENT_MODEL_CONFIG: Readonly<Record<string, PlatformModels>> = {
	implement: {
		claude: {
			model: "sonnet",
			effort: "medium",
			modelEnv: "SUPERHARNESS_IMPLEMENT_CLAUDE_MODEL",
		},
		codex: {
			effort: "medium",
			modelEnv: "SUPERHARNESS_IMPLEMENT_CODEX_MODEL",
		},
		cursor: {
			modelEnv: "SUPERHARNESS_IMPLEMENT_CURSOR_MODEL",
		},
		qoder: {
			effort: "medium",
			modelEnv: "SUPERHARNESS_IMPLEMENT_QODER_MODEL",
		},
	},
	check: {
		claude: {
			model: "opus",
			effort: "high",
			modelEnv: "SUPERHARNESS_REVIEWER_CLAUDE_MODEL",
		},
		codex: {
			effort: "high",
			modelEnv: "SUPERHARNESS_REVIEWER_CODEX_MODEL",
		},
		cursor: {
			modelEnv: "SUPERHARNESS_REVIEWER_CURSOR_MODEL",
		},
		qoder: {
			effort: "high",
			modelEnv: "SUPERHARNESS_REVIEWER_QODER_MODEL",
		},
	},
	"adversarial-reviewer": {
		qoder: {
			effort: "high",
			modelEnv: "SUPERHARNESS_ADVERSARIAL_QODER_MODEL",
		},
	},
	"learn-summarizer": {
		claude: {
			model: "haiku",
			effort: "low",
			modelEnv: "SUPERHARNESS_LEARN_CLAUDE_MODEL",
		},
		codex: {
			effort: "low",
			modelEnv: "SUPERHARNESS_LEARN_CODEX_MODEL",
		},
		qoder: {
			effort: "low",
			modelEnv: "SUPERHARNESS_LEARN_QODER_MODEL",
		},
	},
};

/** 解析平台默认值及可选环境变量覆盖；未知 agent 跟随平台默认。 */
export function resolveAgentModel(
	platform: AgentPlatform,
	agentName: string,
): AgentModelConfig | undefined {
	const definition = AGENT_MODEL_CONFIG[agentName]?.[platform];
	if (!definition) return undefined;
	const override = definition.modelEnv
		? process.env[definition.modelEnv]?.trim()
		: undefined;
	const model = override || definition.model;
	if (!model) return undefined;
	return {
		model,
		...(definition.effort ? { effort: definition.effort } : {}),
	};
}
