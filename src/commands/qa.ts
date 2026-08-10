import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Command, Option } from "commander";
import { parse as parseYaml } from "yaml";
import { log, logError, logSuccess, logWarn } from "../utils/log.js";
import {
	type QaDecision,
	type QaEvidenceRecord,
	type QaVerdict,
	captureQaIssueSources,
	createQaEvidence,
	readLatestQaEvidence,
	recordQaEvidence,
} from "../utils/qa-evidence.js";
import { readVerifiedRevisionSet } from "../utils/revision-set.js";
import { transitionTask } from "../utils/task-transition.js";
import {
	type QaServiceResult,
	type ServiceResult,
	describeE2eVerifyError as describeFreshE2eVerifyError,
	e2eVerifyStdio as freshE2eVerifyStdio,
	runBuiltinE2e as runFreshBuiltinE2e,
} from "./qa-e2e.js";

export function e2eVerifyStdio(jsonMode: boolean): "pipe" | "inherit" {
	return freshE2eVerifyStdio(jsonMode);
}

export function describeE2eVerifyError(
	error: unknown,
	jsonMode: boolean,
): string {
	return describeFreshE2eVerifyError(error, jsonMode);
}

export function runBuiltinE2e(
	taskDir: string,
	jsonMode: boolean,
	execute?: typeof execSync,
): ServiceResult | null {
	return runFreshBuiltinE2e(taskDir, jsonMode, execute);
}

// ── Types ──

interface QaServiceBase {
	name: string;
	enabled?: boolean;
}

interface QaServiceManaged extends QaServiceBase {
	type: "managed";
	endpoint: string;
}

interface QaServiceAutonomous extends QaServiceBase {
	type: "autonomous";
	command: string;
	output?: string;
}

interface QaServiceAgent extends QaServiceBase {
	type: "agent";
	skill: string;
	params?: Record<string, string>;
}

type QaService = QaServiceManaged | QaServiceAutonomous | QaServiceAgent;

interface QaConfig {
	max_fix_rounds: number;
	services: QaService[];
}

interface AgentSignal {
	action: "invoke-skill";
	skill: string;
	params: Record<string, string>;
}

export type { QaServiceResult, ServiceResult } from "./qa-e2e.js";

interface QaSummary {
	total_services: number;
	completed: number;
	signaled: number;
	failed: number;
}

export interface QaResult {
	schema_version: "qa-result/v1";
	task_id: string;
	task_dir: string;
	services: ServiceResult[];
	summary: QaSummary;
	run_id: string;
	implementation_head: string;
	verdict: QaVerdict;
	warning?: string;
}

// ── Config Parsing ──

export function loadQaConfig(configPath: string): QaConfig {
	if (!existsSync(configPath)) {
		return { max_fix_rounds: 3, services: [] };
	}
	const raw = parseYaml(readFileSync(configPath, "utf-8")) as Record<
		string,
		unknown
	>;
	const qa = (raw.qa ?? {}) as Record<string, unknown>;
	return {
		max_fix_rounds: Number(qa.max_fix_rounds) || 3,
		services: Array.isArray(qa.services) ? (qa.services as QaService[]) : [],
	};
}

export function loadTaskId(taskDir: string): string {
	const taskJsonPath = join(taskDir, "task.json");
	if (existsSync(taskJsonPath)) {
		try {
			const task = JSON.parse(readFileSync(taskJsonPath, "utf-8")) as {
				name?: string;
			};
			if (task.name) return task.name;
		} catch {
			// fall through to basename
		}
	}
	return basename(taskDir);
}

export function substituteTask(template: string, taskName: string): string {
	return template.replaceAll("{task}", taskName);
}

// ── Service Executors ──

export function executeManaged(svc: QaServiceManaged): ServiceResult {
	return {
		name: svc.name,
		type: "managed",
		status: "error",
		error: "managed service type not yet implemented",
	};
}

export function executeAutonomous(
	svc: QaServiceAutonomous,
	taskName: string,
	taskDir: string,
): ServiceResult {
	const command = substituteTask(svc.command, taskName);
	// 非零退出码不一定是 infra error——测试框架在用例失败时也返回非零。
	// 先执行，再读 output 文件，只有 output 缺失或为空时才视为 error。
	let exitError: string | null = null;
	try {
		execSync(command, {
			stdio: "pipe",
			cwd: process.cwd(),
			timeout: 600000,
		});
	} catch (e) {
		const err = e as { stderr?: string | Buffer; message?: string };
		exitError =
			typeof err.stderr === "string"
				? err.stderr
				: err.stderr != null
					? err.stderr.toString()
					: "";
		if (!exitError) exitError = err.message ?? String(e);
	}

	let result: QaServiceResult = {
		total: 0,
		passed: 0,
		failed: 0,
		issues: [],
	};
	if (svc.output) {
		const outputPath = substituteTask(svc.output, taskName);
		if (existsSync(outputPath)) {
			try {
				result = JSON.parse(readFileSync(outputPath, "utf-8"));
			} catch {
				// malformed output file, keep zeros
			}
		}
	}

	// 有 output 数据则视为 done（即使退出码非零，用例失败是预期行为）
	if (result.total > 0 || !exitError) {
		const outputFile = join(taskDir, `qa-results-${svc.name}.json`);
		writeFileSync(outputFile, JSON.stringify(result, null, 2));
		return {
			name: svc.name,
			type: "autonomous",
			status: "done",
			result,
			output_file: outputFile,
		};
	}

	return {
		name: svc.name,
		type: "autonomous",
		status: "error",
		error: exitError ?? "执行失败且无 output",
	};
}

export function generateAgentSignal(
	svc: QaServiceAgent,
	taskName: string,
): ServiceResult {
	const params: Record<string, string> = {};
	if (svc.params) {
		for (const [key, value] of Object.entries(svc.params)) {
			params[key] = substituteTask(value, taskName);
		}
	}
	return {
		name: svc.name,
		type: "agent",
		status: "signal",
		signal: {
			action: "invoke-skill",
			skill: svc.skill,
			params,
		},
	};
}

function executeService(
	svc: QaService,
	taskName: string,
	taskDir: string,
): ServiceResult {
	const raw = svc as QaServiceBase & { type: string };
	switch (raw.type) {
		case "managed":
			return executeManaged(raw as QaServiceManaged);
		case "autonomous":
			return executeAutonomous(raw as QaServiceAutonomous, taskName, taskDir);
		case "agent":
			return generateAgentSignal(raw as QaServiceAgent, taskName);
		default:
			return {
				name: raw.name,
				type: raw.type,
				status: "error",
				error: `未知 service type: ${raw.type}`,
			};
	}
}

// ── Output Formatting ──

function formatHumanReadable(output: QaResult): void {
	log(`QA 评估: ${output.task_id}`);
	if (output.warning) logWarn(output.warning);

	if (output.services.length === 0) {
		log("无 QA 服务配置");
		return;
	}

	log(`发现 ${output.services.length} 个 QA 服务:`);
	let idx = 1;
	for (const svc of output.services) {
		const prefix = `  ${idx}. ${svc.name} (${svc.type})`;
		if (svc.status === "signal") {
			log(`${prefix}`);
			log("     -> 需要 AI agent 执行，请使用 --json 模式获取指令信号");
		} else if (svc.status === "done" && svc.result) {
			const { passed, total } = svc.result;
			if (svc.result.failed === 0) {
				logSuccess(`${prefix} OK 通过 (${passed}/${total})`);
			} else {
				logError(
					`${prefix} FAIL 失败 (${passed}/${total}), ${svc.result.failed} 个 issue`,
				);
			}
		} else if (svc.status === "error") {
			logError(`${prefix} ERROR ${svc.error ?? ""}`);
		}
		idx++;
	}

	const { completed, signaled, failed } = output.summary;
	log(
		`汇总: ${completed} 项完成, ${signaled} 项待 AI agent 执行, ${failed} 项失败`,
	);
}

// ── Main Command ──

export interface QaRunOptions {
	taskDir: string;
	configPath: string;
	jsonMode?: boolean;
	services?: string;
}

export interface QaDependencies {
	projectDir?: string;
	services?: QaService[];
	executeService?: (
		service: QaService,
		taskName: string,
		taskDir: string,
	) => ServiceResult;
	runBuiltinE2e?: (taskDir: string, jsonMode: boolean) => ServiceResult | null;
}

function taskProjectDir(taskDir: string): string {
	return dirname(dirname(dirname(taskDir)));
}

function qaVerdict(results: ServiceResult[]): QaVerdict {
	if (results.some((result) => result.status === "signal")) return "pending";
	if (
		results.length === 0 ||
		results.some((result) => result.status === "error")
	)
		return "error";
	return results.some((result) => result.result?.failed) ? "fail" : "pass";
}

function qaSummary(results: ServiceResult[]): QaSummary {
	return {
		total_services: results.length,
		completed: results.filter((result) => result.status === "done").length,
		signaled: results.filter((result) => result.status === "signal").length,
		failed: results.filter((result) => result.status === "error").length,
	};
}

function qaEvidenceFailureCount(results: ServiceResult[]): number {
	return results.reduce(
		(total, result) =>
			total +
			(result.status === "error" ? 1 : 0) +
			(result.result?.failed ?? 0),
		0,
	);
}

export async function runQa(
	options: QaRunOptions,
	dependencies: QaDependencies = {},
): Promise<QaResult> {
	const projectDir = dependencies.projectDir ?? taskProjectDir(options.taskDir);
	const task = JSON.parse(
		readFileSync(join(options.taskDir, "task.json"), "utf-8"),
	) as { phase?: string };
	if (task.phase && task.phase !== "complete" && task.phase !== "qa")
		throw new Error(`QA 只能从 complete 或 qa 运行，当前为 ${task.phase}`);

	let services = (
		dependencies.services ?? loadQaConfig(options.configPath).services
	).filter((service) => service.enabled !== false);
	if (options.services) {
		const selected = new Set(
			options.services.split(",").map((name) => name.trim()),
		);
		services = services.filter((service) => selected.has(service.name));
	}
	if (
		task.phase === "complete" &&
		services.length === 0 &&
		!existsSync(join(options.taskDir, "e2e-cases.yaml"))
	)
		throw new Error(
			"没有可运行的 QA 来源：请启用 qa.services 或生成 e2e-cases.yaml",
		);
	const revisionSet = task.phase
		? readVerifiedRevisionSet(options.taskDir)
		: undefined;
	const implementationHead = revisionSet
		? revisionSet.repositories[revisionSet.primary_repo].head
		: "";
	if (task.phase === "complete")
		transitionTask(projectDir, basename(options.taskDir), "qa");
	const execute = dependencies.executeService ?? executeService;
	const results = services.map((service) =>
		execute(service, loadTaskId(options.taskDir), options.taskDir),
	);
	const e2e = (dependencies.runBuiltinE2e ?? runBuiltinE2e)(
		options.taskDir,
		options.jsonMode === true,
	);
	if (e2e) results.push(e2e);
	const summary = qaSummary(results);
	const verdict = qaVerdict(results);
	const evidence = createQaEvidence(
		revisionSet ?? implementationHead,
		verdict,
		{
			total: summary.total_services,
			completed: summary.completed,
			failed: qaEvidenceFailureCount(results),
			issueSources: captureQaIssueSources(options.taskDir, results),
		},
	);
	if (task.phase) {
		recordQaEvidence(options.taskDir, evidence);
	}
	const transition =
		task.phase && verdict === "pass"
			? transitionTask(projectDir, basename(options.taskDir), "complete")
			: undefined;
	return {
		schema_version: "qa-result/v1",
		task_id: loadTaskId(options.taskDir),
		task_dir: options.taskDir,
		services: results,
		summary,
		run_id: evidence.run_id,
		implementation_head: implementationHead,
		verdict,
		...(transition?.warning ? { warning: transition.warning } : {}),
	};
}

export interface QaDecisionOptions {
	taskDir: string;
	decision: Exclude<QaDecision, "none">;
	projectDir?: string;
}

export type QaDecisionResult = QaEvidenceRecord & { warning?: string };

export function decideQa(options: QaDecisionOptions): QaDecisionResult {
	if (options.decision !== "accept-risk" && options.decision !== "fix")
		throw new Error(`Invalid QA decision: ${String(options.decision)}`);
	const revisionSet = readVerifiedRevisionSet(options.taskDir);
	const evidence = readLatestQaEvidence(options.taskDir, revisionSet);
	if (
		!evidence ||
		(evidence.verdict !== "fail" && evidence.verdict !== "error")
	)
		throw new Error("没有可决定的当前 QA fail/error 结果");
	const task = JSON.parse(
		readFileSync(join(options.taskDir, "task.json"), "utf-8"),
	) as { phase?: string };
	if (task.phase !== "qa") throw new Error("QA 决定只能在 qa 阶段执行");
	const decisionEvidence = {
		...evidence,
		decision: options.decision,
		recorded_at: new Date().toISOString(),
	};
	recordQaEvidence(options.taskDir, decisionEvidence);
	const transition = transitionTask(
		options.projectDir ?? taskProjectDir(options.taskDir),
		basename(options.taskDir),
		options.decision === "fix" ? "implement" : "complete",
	);
	return {
		...decisionEvidence,
		...(transition.warning ? { warning: transition.warning } : {}),
	};
}

export const qaCommand = new Command("qa")
	.description("QA 评估 — 调用配置的 QA 服务 + 内置 E2E 验证")
	.requiredOption("--task <dir>", "任务目录路径")
	.option("--config <path>", "config.yaml 路径", ".superharness/config.yaml")
	.option("--json", "输出 JSON 格式（供 AI agent 解析）")
	.option("--services <names>", "只执行指定的 service（逗号分隔）")
	.addOption(
		new Option("--decision <decision>", "记录 accept-risk 或 fix 决定").choices(
			["accept-risk", "fix"],
		),
	)
	.action(
		async (opts: {
			task: string;
			config: string;
			json?: boolean;
			services?: string;
			decision?: Exclude<QaDecision, "none">;
		}) => {
			if (
				opts.decision &&
				(opts.services || opts.config !== ".superharness/config.yaml")
			)
				throw new Error("--decision 不能与服务运行参数一起使用");
			if (opts.decision) {
				const result = decideQa({
					taskDir: opts.task,
					decision: opts.decision,
				});
				if (result.warning) logWarn(result.warning);
				return;
			}
			const output = await runQa({
				taskDir: opts.task,
				configPath: opts.config,
				jsonMode: opts.json,
				services: opts.services,
			});

			if (opts.json) {
				process.stdout.write(JSON.stringify(output, null, 2));
				process.stdout.write("\n");
			} else {
				formatHumanReadable(output);
			}
		},
	);
