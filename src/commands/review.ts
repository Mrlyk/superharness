import { join } from "node:path";
import { Command } from "commander";
import type { ReviewRebuttal } from "../review/protocol.js";
import {
	detectReviewProviders,
	getProviderInstallHint,
} from "../review/providers.js";
import {
	type DocumentReviewDependencies,
	haltDocumentReview,
	resolveDocumentReview,
	runDocumentReview,
} from "../review/runtime.js";
import type {
	ReviewHost,
	ReviewProviderDetectionDependencies,
	ReviewProviderId,
	ReviewResolutionChoice,
} from "../review/types.js";

export interface ReviewCommandDependencies extends DocumentReviewDependencies {
	detectionDependencies?: ReviewProviderDetectionDependencies;
	cwd?: () => string;
	writeOutput?: (value: string) => void;
	writeError?: (value: string) => void;
}

const HOSTS = new Set<ReviewHost>(["codex", "qoder", "claude-code", "unknown"]);
const PROVIDERS = new Set<ReviewProviderId>(["codex", "qoder", "claude-code"]);
const RESOLUTION_CHOICES = new Set<ReviewResolutionChoice>([
	"reviewer",
	"author",
]);

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function parseRebuttal(value?: string): ReviewRebuttal | undefined {
	if (!value) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		throw new Error("--rebuttal must be a JSON object");
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("--rebuttal must be a JSON object");
	}
	const rebuttal = parsed as Record<string, unknown>;
	if (
		typeof rebuttal.finding !== "string" ||
		typeof rebuttal.evidence !== "string" ||
		typeof rebuttal.response !== "string"
	) {
		throw new Error("--rebuttal requires finding, evidence, and response");
	}
	return {
		finding: rebuttal.finding,
		evidence: rebuttal.evidence,
		response: rebuttal.response,
	};
}

function parseTarget(value: string): "prd" | "plan" {
	if (value !== "prd" && value !== "plan") {
		throw new Error(`Unsupported review target: ${value}`);
	}
	return value;
}

export function createReviewCommand(
	dependencies: ReviewCommandDependencies = {},
): Command {
	const cwd = dependencies.cwd ?? process.cwd;
	const writeOutput =
		dependencies.writeOutput ?? ((value) => process.stdout.write(value));
	const writeError =
		dependencies.writeError ?? ((value) => process.stderr.write(value));

	const providersCommand = new Command("providers")
		.description("列出当前宿主可用的外部文档 reviewer")
		.requiredOption("--host <host>", "当前宿主")
		.action(async (options: { host: string }) => {
			try {
				if (!HOSTS.has(options.host as ReviewHost)) {
					throw new Error(`Unsupported review host: ${options.host}`);
				}
				const host = options.host as ReviewHost;
				const providers = await detectReviewProviders(
					{ host },
					dependencies.detectionDependencies,
				);
				writeOutput(
					`${JSON.stringify({
						providers,
						...(providers.length === 0
							? { installHint: getProviderInstallHint(host) }
							: {}),
					})}\n`,
				);
			} catch (error) {
				process.exitCode = 1;
				writeError(`${JSON.stringify({ error: errorMessage(error) })}\n`);
			}
		});

	const runCommand = new Command("run")
		.description("运行一轮 PRD 或 Plan 对抗审查")
		.requiredOption("--task <task-id>", "任务目录名")
		.requiredOption("--target <target>", "审查目标: prd|plan")
		.requiredOption("--provider <provider>", "reviewer provider")
		.option("--rebuttal <json>", "finding、evidence、response 组成的 JSON")
		.action(
			async (options: {
				task: string;
				target: string;
				provider: string;
				rebuttal?: string;
			}) => {
				try {
					const target = parseTarget(options.target);
					if (!PROVIDERS.has(options.provider as ReviewProviderId)) {
						throw new Error(`Unsupported review provider: ${options.provider}`);
					}
					const projectRoot = cwd();
					const result = await runDocumentReview(
						{
							projectRoot,
							taskDir: join(
								projectRoot,
								".superharness",
								"tasks",
								options.task,
							),
							target,
							provider: options.provider as ReviewProviderId,
							rebuttal: parseRebuttal(options.rebuttal),
						},
						{
							invokeProvider: dependencies.invokeProvider,
							now: dependencies.now,
						},
					);
					writeOutput(`${JSON.stringify(result)}\n`);
				} catch (error) {
					process.exitCode = 1;
					writeError(`${JSON.stringify({ error: errorMessage(error) })}\n`);
				}
			},
		);

	const haltCommand = new Command("halt")
		.description("第三轮仍有分歧时停止自动审查")
		.requiredOption("--task <task-id>", "任务目录名")
		.requiredOption("--target <target>", "审查目标: prd|plan")
		.action((options: { task: string; target: string }) => {
			try {
				const projectRoot = cwd();
				const result = haltDocumentReview(
					{
						taskDir: join(projectRoot, ".superharness", "tasks", options.task),
						target: parseTarget(options.target),
					},
					{ now: dependencies.now },
				);
				writeOutput(`${JSON.stringify(result)}\n`);
			} catch (error) {
				process.exitCode = 1;
				writeError(`${JSON.stringify({ error: errorMessage(error) })}\n`);
			}
		});

	const resolveCommand = new Command("resolve")
		.description("持久化用户对第三轮分歧的最终裁决")
		.requiredOption("--task <task-id>", "任务目录名")
		.requiredOption("--target <target>", "审查目标: prd|plan")
		.requiredOption("--choice <choice>", "最终选择: reviewer|author")
		.action((options: { task: string; target: string; choice: string }) => {
			try {
				if (!RESOLUTION_CHOICES.has(options.choice as ReviewResolutionChoice)) {
					throw new Error(`Unsupported review resolution: ${options.choice}`);
				}
				const projectRoot = cwd();
				const result = resolveDocumentReview(
					{
						taskDir: join(projectRoot, ".superharness", "tasks", options.task),
						target: parseTarget(options.target),
						choice: options.choice as ReviewResolutionChoice,
					},
					{ now: dependencies.now },
				);
				writeOutput(`${JSON.stringify(result)}\n`);
			} catch (error) {
				process.exitCode = 1;
				writeError(`${JSON.stringify({ error: errorMessage(error) })}\n`);
			}
		});

	return new Command("review")
		.description("多模型对抗文档审查")
		.addCommand(providersCommand)
		.addCommand(runCommand)
		.addCommand(haltCommand)
		.addCommand(resolveCommand);
}

export const reviewCommand = createReviewCommand();
