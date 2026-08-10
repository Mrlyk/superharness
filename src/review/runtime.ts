/**
- Create Time: 2026/7/21 12:26
- Description:
  - 编排单轮与最多三轮的 PRD/Plan 对抗审查。
  - 串联上下文、Provider、输出协议、审查账本、Trace 和用户裁决。
  *
  - 输出格式：返回 DocumentReviewResult 或 DocumentReviewStateResult。
*/
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TaskTraceEvent, appendTaskTrace } from "../utils/task-store.js";
import { type ReviewTarget, buildReviewContext } from "./context.js";
import {
	type ReviewFailureReason,
	type ReviewResolution,
	type ReviewRoundRecord,
	type ReviewStateStatus,
	getReviewProgress,
	hashReviewContext,
	markReviewResolved,
	markReviewUserDecision,
	persistReviewRound,
	readCurrentReviewState,
} from "./ledger.js";
import { invokeReviewProvider } from "./process.js";
import {
	REVIEW_OUTPUT_SCHEMA,
	type ReviewRebuttal,
	type ReviewVerdict,
	type UnparsedReview,
	buildReviewPrompt,
	parseReviewOutput,
} from "./protocol.js";
import type {
	ReviewProcessResult,
	ReviewProviderId,
	ReviewProviderInvocationRequest,
	ReviewResolutionChoice,
} from "./types.js";

export interface RunDocumentReviewRequest {
	projectRoot?: string;
	taskDir: string;
	target: ReviewTarget;
	provider: ReviewProviderId;
	rebuttal?: ReviewRebuttal;
	timeoutMs?: number;
}

export interface DocumentReviewDependencies {
	invokeProvider?: (
		request: ReviewProviderInvocationRequest,
	) => Promise<ReviewProcessResult>;
	now?: () => Date;
}

export interface DocumentReviewResult {
	target: ReviewTarget;
	provider: ReviewProviderId;
	round: number;
	status: ReviewStateStatus;
	documentHash: string;
	verdict?: ReviewVerdict;
	failure?: {
		reason: ReviewFailureReason;
		detail: string;
	};
	unparsed?: UnparsedReview;
}

export interface ChangeDocumentReviewStateRequest {
	taskDir: string;
	target: ReviewTarget;
}

export interface DocumentReviewStateResult {
	target: ReviewTarget;
	provider: ReviewProviderId;
	round: number;
	status: "user-decision" | "resolved";
	documentHash: string;
	resolution?: ReviewResolution;
}

export interface ResolveDocumentReviewRequest
	extends ChangeDocumentReviewStateRequest {
	choice: ReviewResolutionChoice;
}

interface PreparedInvocation {
	request: ReviewProviderInvocationRequest;
	cleanup: () => void;
}

interface PrepareInvocationRequest {
	provider: ReviewProviderId;
	prompt: string;
	taskDir: string;
	timeoutMs: number;
}

interface ReviewTraceEvent extends TaskTraceEvent {
	target: ReviewTarget;
	provider: ReviewProviderId;
	verdict?: string;
	reason?: string;
	durationMs?: number;
	choice?: ReviewResolutionChoice;
}

const MAX_REVIEW_ROUNDS = 3;

function prepareInvocation(
	request: PrepareInvocationRequest,
): PreparedInvocation {
	const common = {
		input: request.prompt,
		timeoutMs: request.timeoutMs,
		cwd: request.taskDir,
	};
	if (request.provider === "qoder") {
		return {
			request: {
				command: "qodercli",
				args: [
					"--print",
					"--no-session-persistence",
					"--tools",
					"Read",
					"--permission-mode",
					"dont_ask",
				],
				...common,
			},
			cleanup: () => undefined,
		};
	}
	if (request.provider === "claude-code") {
		return {
			request: {
				command: "claude",
				args: [
					"--print",
					"--no-session-persistence",
					"--tools",
					"Read",
					"--permission-mode",
					"plan",
					"--json-schema",
					JSON.stringify(REVIEW_OUTPUT_SCHEMA),
				],
				...common,
			},
			cleanup: () => undefined,
		};
	}
	const schemaDir = mkdtempSync(join(tmpdir(), "superharness-review-schema-"));
	const schemaPath = join(schemaDir, "schema.json");
	writeFileSync(schemaPath, JSON.stringify(REVIEW_OUTPUT_SCHEMA));
	return {
		request: {
			command: "codex",
			args: [
				"exec",
				"--sandbox",
				"read-only",
				"--ephemeral",
				"--output-schema",
				schemaPath,
				"-",
			],
			...common,
		},
		cleanup: () => rmSync(schemaDir, { recursive: true, force: true }),
	};
}

function appendReviewTrace(taskDir: string, event: ReviewTraceEvent): void {
	appendTaskTrace(join(taskDir, "trace.jsonl"), event);
}

function failedProcess(error: unknown): ReviewProcessResult {
	return {
		stdout: "",
		stderr: "",
		exitCode: null,
		signal: null,
		timedOut: false,
		durationMs: 0,
		spawnError: error instanceof Error ? error.message : String(error),
	};
}

function invocationFailure(
	result: ReviewProcessResult,
): { reason: ReviewFailureReason; detail: string } | null {
	if (result.spawnError && /ENOENT|not found/i.test(result.spawnError)) {
		return { reason: "provider-missing", detail: result.spawnError };
	}
	if (result.spawnError) {
		return { reason: "invocation-failed", detail: result.spawnError };
	}
	if (result.timedOut) {
		return {
			reason: "invocation-failed",
			detail: "provider invocation timed out",
		};
	}
	if (result.exitCode !== 0) {
		return {
			reason: "invocation-failed",
			detail: result.stderr || `provider exited with code ${result.exitCode}`,
		};
	}
	return null;
}

function outputFailure(unparsed: UnparsedReview): ReviewFailureReason {
	return unparsed.reason === "unrecognized-output"
		? "unparsed"
		: "invalid-output";
}

export function haltDocumentReview(
	request: ChangeDocumentReviewStateRequest,
	dependencies: Pick<DocumentReviewDependencies, "now"> = {},
): DocumentReviewStateResult {
	const state = readCurrentReviewState(request.taskDir, request.target);
	if (
		!state ||
		!state.current ||
		state.status !== "revise" ||
		state.rounds < MAX_REVIEW_ROUNDS ||
		!state.provider
	) {
		throw new Error("Only a current third-round disagreement can be halted");
	}
	const ts = (dependencies.now ?? (() => new Date()))().toISOString();
	markReviewUserDecision({
		taskDir: request.taskDir,
		target: request.target,
		documentHash: state.documentHash,
		updatedAt: ts,
	});
	appendReviewTrace(request.taskDir, {
		ts,
		phase: "review",
		event: "review:halted",
		detail: "maximum automatic review rounds reached",
		target: request.target,
		provider: state.provider,
		round: state.rounds,
		reason: "max-rounds",
	});
	return {
		target: request.target,
		provider: state.provider,
		round: state.rounds,
		status: "user-decision",
		documentHash: state.documentHash,
	};
}

export function resolveDocumentReview(
	request: ResolveDocumentReviewRequest,
	dependencies: Pick<DocumentReviewDependencies, "now"> = {},
): DocumentReviewStateResult {
	const state = readCurrentReviewState(request.taskDir, request.target);
	if (!state) {
		throw new Error("Cannot resolve a review without persisted rounds");
	}
	const documentHash = state.current
		? state.documentHash
		: state.currentDocumentHash;
	const ts = (dependencies.now ?? (() => new Date()))().toISOString();
	const resolution = markReviewResolved({
		taskDir: request.taskDir,
		target: request.target,
		documentHash,
		choice: request.choice,
		updatedAt: ts,
	});
	appendReviewTrace(request.taskDir, {
		ts,
		phase: "review",
		event: "review:resolved",
		detail: `user chose ${request.choice} position`,
		target: request.target,
		provider: resolution.provider,
		round: resolution.round,
		choice: request.choice,
	});
	return {
		target: request.target,
		provider: resolution.provider,
		round: resolution.round,
		status: "resolved",
		documentHash,
		resolution,
	};
}

export async function runDocumentReview(
	request: RunDocumentReviewRequest,
	dependencies: DocumentReviewDependencies = {},
): Promise<DocumentReviewResult> {
	const now = dependencies.now ?? (() => new Date());
	const invoke = dependencies.invokeProvider ?? invokeReviewProvider;
	const context = buildReviewContext({
		projectRoot: request.projectRoot,
		taskDir: request.taskDir,
		target: request.target,
	});
	const documentHash = hashReviewContext(context);
	const completedRounds = getReviewProgress({
		taskDir: request.taskDir,
		target: request.target,
		documentHash,
	});
	const round = completedRounds + 1;
	if (round > MAX_REVIEW_ROUNDS) {
		return haltDocumentReview(request, { now });
	}

	const ts = now().toISOString();
	appendReviewTrace(request.taskDir, {
		ts,
		phase: "review",
		event: "review:requested",
		detail: `requested ${request.target} review with ${request.provider}`,
		target: request.target,
		provider: request.provider,
		round,
	});
	const prompt = buildReviewPrompt({
		context,
		format: request.provider === "qoder" ? "signal" : "json",
		rebuttal: request.rebuttal,
	});
	const prepared = prepareInvocation({
		provider: request.provider,
		prompt,
		taskDir: request.taskDir,
		timeoutMs: request.timeoutMs ?? 120_000,
	});
	let processResult: ReviewProcessResult;
	try {
		processResult = await invoke(prepared.request);
	} catch (error) {
		processResult = failedProcess(error);
	} finally {
		prepared.cleanup();
	}

	const failure = invocationFailure(processResult);
	let verdict: ReviewVerdict | undefined;
	let unparsed: UnparsedReview | undefined;
	let status: ReviewStateStatus = "failed";
	let classifiedFailure = failure;
	if (!failure) {
		const parsed = parseReviewOutput({ output: processResult.stdout });
		if (parsed.parsed) {
			verdict = parsed;
			status = parsed.verdict === "APPROVED" ? "approved" : "revise";
		} else {
			unparsed = parsed;
			classifiedFailure = {
				reason: outputFailure(parsed),
				detail: parsed.reason,
			};
		}
	}

	const record: ReviewRoundRecord = {
		round,
		provider: request.provider,
		createdAt: ts,
		durationMs: processResult.durationMs,
		rebuttal: request.rebuttal,
		verdict,
		unparsed,
		failureReason: classifiedFailure?.reason,
		failureDetail: classifiedFailure?.detail,
		rawOutput: processResult.stdout,
		stderr: processResult.stderr,
	};
	persistReviewRound({
		taskDir: request.taskDir,
		target: request.target,
		documentHash,
		status,
		record,
	});
	if (verdict) {
		appendReviewTrace(request.taskDir, {
			ts,
			phase: "review",
			event: "review:verdict",
			detail: `${verdict.verdict} findings=${verdict.findings.length}`,
			target: request.target,
			provider: request.provider,
			round,
			verdict: verdict.verdict,
			durationMs: processResult.durationMs,
		});
	} else if (classifiedFailure) {
		appendReviewTrace(request.taskDir, {
			ts,
			phase: "review",
			event: "review:failed",
			detail: classifiedFailure.detail,
			target: request.target,
			provider: request.provider,
			round,
			reason: classifiedFailure.reason,
			durationMs: processResult.durationMs,
		});
	}
	return {
		target: request.target,
		provider: request.provider,
		round,
		status,
		documentHash,
		verdict,
		failure: classifiedFailure ?? undefined,
		unparsed,
	};
}
