/**
- Create Time: 2026/7/21 12:26
- Description:
  - 按文档内容版本持久化每轮审查、反驳和用户裁决。
  - 识别当前结论与过期结论，并维护审查状态。
  *
  - 输出格式：写入 review-ledger.json，并同步生成可读的 review-ledger.md。
*/
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
	type ReviewContext,
	type ReviewTarget,
	buildReviewContext,
} from "./context.js";
import type {
	ReviewRebuttal,
	ReviewVerdict,
	UnparsedReview,
} from "./protocol.js";
import type { ReviewProviderId, ReviewResolutionChoice } from "./types.js";

export type ReviewFailureReason =
	| "provider-missing"
	| "invocation-failed"
	| "invalid-output"
	| "unparsed";

export type ReviewStateStatus =
	| "approved"
	| "revise"
	| "failed"
	| "user-decision"
	| "resolved";

export interface ReviewResolution {
	target: ReviewTarget;
	choice: ReviewResolutionChoice;
	resolvedBy: "user";
	provider: ReviewProviderId;
	round: number;
	sourceDocumentHash: string;
	updatedAt: string;
}

export interface ReviewRoundRecord {
	round: number;
	provider: ReviewProviderId;
	createdAt: string;
	durationMs: number;
	rebuttal?: ReviewRebuttal;
	verdict?: ReviewVerdict;
	unparsed?: UnparsedReview;
	failureReason?: ReviewFailureReason;
	failureDetail?: string;
	rawOutput: string;
	stderr: string;
}

interface ReviewDocumentVersion {
	documentHash: string;
	status: ReviewStateStatus;
	updatedAt: string;
	rounds: ReviewRoundRecord[];
	resolution?: ReviewResolution;
}

interface ReviewTargetLedger {
	versions: ReviewDocumentVersion[];
}

interface ReviewLedger {
	version: 1;
	targets: Partial<Record<ReviewTarget, ReviewTargetLedger>>;
}

export type CurrentReviewState =
	| {
			target: ReviewTarget;
			current: true;
			status: ReviewStateStatus;
			documentHash: string;
			rounds: number;
			provider?: ReviewProviderId;
			verdict?: ReviewVerdict;
			resolution?: ReviewResolution;
	  }
	| {
			target: ReviewTarget;
			current: false;
			status: "stale";
			previousDocumentHash: string;
			currentDocumentHash: string;
			rounds: number;
	  };

interface PersistReviewRoundRequest {
	taskDir: string;
	target: ReviewTarget;
	documentHash: string;
	status: ReviewStateStatus;
	record: ReviewRoundRecord;
}

interface MarkUserDecisionRequest {
	taskDir: string;
	target: ReviewTarget;
	documentHash: string;
	updatedAt: string;
}

interface MarkReviewResolvedRequest {
	taskDir: string;
	target: ReviewTarget;
	documentHash: string;
	choice: ReviewResolutionChoice;
	updatedAt: string;
}

interface ReviewProgressRequest {
	taskDir: string;
	target: ReviewTarget;
	documentHash: string;
}

const LEDGER_JSON = "review-ledger.json";
const LEDGER_MARKDOWN = "review-ledger.md";

export function hashReviewContext(context: ReviewContext): string {
	const hash = createHash("sha256");
	for (const material of context.materials) {
		hash.update(material.role);
		hash.update("\0");
		hash.update(readFileSync(material.path));
		hash.update("\0");
	}
	hash.update(context.originalRequirementSummary ?? "");
	hash.update("\0");
	hash.update(context.gitDiff ?? "");
	return hash.digest("hex");
}

function emptyLedger(): ReviewLedger {
	return { version: 1, targets: {} };
}

function readLedger(taskDir: string): ReviewLedger {
	const path = join(taskDir, LEDGER_JSON);
	if (!existsSync(path)) return emptyLedger();
	const value = JSON.parse(readFileSync(path, "utf8")) as ReviewLedger;
	if (value.version !== 1 || !value.targets) {
		throw new Error(`Invalid review ledger: ${path}`);
	}
	return value;
}

function writeAtomic(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(tempPath, content);
		renameSync(tempPath, path);
	} catch (error) {
		rmSync(tempPath, { force: true });
		throw error;
	}
}

function renderRebuttal(rebuttal?: ReviewRebuttal): string[] {
	if (!rebuttal) return [];
	return [
		"Rebuttal:",
		`- Finding: ${rebuttal.finding}`,
		`- Evidence: ${rebuttal.evidence}`,
		`- Response: ${rebuttal.response}`,
	];
}

function renderFindings(verdict?: ReviewVerdict): string[] {
	if (!verdict) return [];
	if (verdict.findings.length === 0) return ["Findings: none"];
	return [
		"Findings:",
		...verdict.findings.flatMap((finding) => [
			`- [${finding.severity}] ${finding.id} — ${finding.summary}`,
			`  Evidence: ${finding.evidence}`,
			`  Recommendation: ${finding.recommendation}`,
		]),
	];
}

function renderLedger(ledger: ReviewLedger): string {
	const lines = ["# Adversarial Review Ledger"];
	for (const target of ["prd", "plan"] as const) {
		const targetLedger = ledger.targets[target];
		if (!targetLedger) continue;
		lines.push("", `## ${target.toUpperCase()}`);
		for (const version of targetLedger.versions) {
			lines.push(
				"",
				`### ${version.documentHash}`,
				`Status: ${version.status}`,
			);
			if (version.resolution) {
				lines.push(
					`Resolution: ${version.resolution.resolvedBy} chose ${version.resolution.choice} for ${version.resolution.target}`,
					`Source: ${version.resolution.sourceDocumentHash} round ${version.resolution.round} — ${version.resolution.provider}`,
				);
			}
			for (const round of version.rounds) {
				lines.push(
					"",
					`#### Round ${round.round} — ${round.provider}`,
					`Duration: ${round.durationMs}ms`,
					...(round.verdict
						? [
								`Verdict: ${round.verdict.verdict}`,
								`Summary: ${round.verdict.summary}`,
							]
						: []),
					...renderFindings(round.verdict),
					...renderRebuttal(round.rebuttal),
					...(round.failureReason
						? [`Failure: ${round.failureReason} — ${round.failureDetail ?? ""}`]
						: []),
					"Raw output:",
					"```text",
					round.rawOutput,
					"```",
					"Stderr:",
					"```text",
					round.stderr,
					"```",
				);
			}
		}
	}
	return `${lines.join("\n")}\n`;
}

function writeLedger(taskDir: string, ledger: ReviewLedger): void {
	writeAtomic(
		join(taskDir, LEDGER_JSON),
		`${JSON.stringify(ledger, null, 2)}\n`,
	);
	writeAtomic(join(taskDir, LEDGER_MARKDOWN), renderLedger(ledger));
}

function findVersion(
	ledger: ReviewLedger,
	request: ReviewProgressRequest,
): ReviewDocumentVersion | undefined {
	return [...(ledger.targets[request.target]?.versions ?? [])]
		.reverse()
		.find((version) => version.documentHash === request.documentHash);
}

export function getReviewProgress(request: ReviewProgressRequest): number {
	return findVersion(readLedger(request.taskDir), request)?.rounds.length ?? 0;
}

export function persistReviewRound(request: PersistReviewRoundRequest): void {
	const ledger = readLedger(request.taskDir);
	const targetLedger = ledger.targets[request.target] ?? { versions: [] };
	ledger.targets[request.target] = targetLedger;
	let version = [...targetLedger.versions]
		.reverse()
		.find((item) => item.documentHash === request.documentHash);
	if (!version) {
		version = {
			documentHash: request.documentHash,
			status: request.status,
			updatedAt: request.record.createdAt,
			rounds: [],
		};
		targetLedger.versions.push(version);
	}
	version.status = request.status;
	version.updatedAt = request.record.createdAt;
	version.rounds.push(request.record);
	writeLedger(request.taskDir, ledger);
}

export function markReviewUserDecision(request: MarkUserDecisionRequest): void {
	const ledger = readLedger(request.taskDir);
	const version = findVersion(ledger, request);
	if (!version) {
		throw new Error("Cannot halt a review without persisted rounds");
	}
	version.status = "user-decision";
	version.updatedAt = request.updatedAt;
	writeLedger(request.taskDir, ledger);
}

export function markReviewResolved(
	request: MarkReviewResolvedRequest,
): ReviewResolution {
	const ledger = readLedger(request.taskDir);
	const targetLedger = ledger.targets[request.target];
	const source = [...(targetLedger?.versions ?? [])]
		.reverse()
		.find((version) => version.status === "user-decision");
	const sourceRound = source?.rounds.at(-1);
	if (!targetLedger || !source || !sourceRound) {
		throw new Error(
			"Cannot resolve a review that is not awaiting user decision",
		);
	}
	const resolution: ReviewResolution = {
		target: request.target,
		choice: request.choice,
		resolvedBy: "user",
		provider: sourceRound.provider,
		round: sourceRound.round,
		sourceDocumentHash: source.documentHash,
		updatedAt: request.updatedAt,
	};
	source.status = "resolved";
	source.updatedAt = request.updatedAt;
	source.resolution = resolution;
	let current = findVersion(ledger, request);
	if (!current) {
		current = {
			documentHash: request.documentHash,
			status: "resolved",
			updatedAt: request.updatedAt,
			rounds: [],
		};
		targetLedger.versions.push(current);
	}
	current.status = "resolved";
	current.updatedAt = request.updatedAt;
	current.resolution = resolution;
	writeLedger(request.taskDir, ledger);
	return resolution;
}

export function readCurrentReviewState(
	taskDir: string,
	target: ReviewTarget,
): CurrentReviewState | null {
	const ledger = readLedger(taskDir);
	const versions = ledger.targets[target]?.versions ?? [];
	if (versions.length === 0) return null;
	const context = buildReviewContext({ taskDir, target });
	const currentDocumentHash = hashReviewContext(context);
	const current = [...versions]
		.reverse()
		.find((version) => version.documentHash === currentDocumentHash);
	if (!current) {
		const previous = versions.at(-1) as ReviewDocumentVersion;
		return {
			target,
			current: false,
			status: "stale",
			previousDocumentHash: previous.documentHash,
			currentDocumentHash,
			rounds: previous.rounds.length,
		};
	}
	const lastRound = current.rounds.at(-1);
	return {
		target,
		current: true,
		status: current.status,
		documentHash: current.documentHash,
		rounds: current.resolution?.round ?? current.rounds.length,
		provider: current.resolution?.provider ?? lastRound?.provider,
		verdict: lastRound?.verdict,
		resolution: current.resolution,
	};
}
