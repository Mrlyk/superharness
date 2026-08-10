import { createHash } from "node:crypto";
import {
	existsSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
	type RevisionRepository,
	type RevisionSet,
	readVerifiedRevisionSet,
} from "./revision-set.js";
import { appendTaskTrace } from "./task-store.js";

export type QaVerdict = "pass" | "fail" | "error" | "pending";
export type QaDecision = "none" | "accept-risk" | "fix";

export interface QaIssueSourceRef {
	service: string;
	path: string;
	sha256: string;
}

export interface ResolvedQaIssueSource extends QaIssueSourceRef {
	absolute_path: string;
}

interface QaEvidenceBase {
	run_id: string;
	implementation_head: string;
	verdict: QaVerdict;
	decision: QaDecision;
	total_services: number;
	completed: number;
	failed: number;
	issue_sources?: QaIssueSourceRef[];
	recorded_at: string;
}

export interface QaEvidenceV1 extends QaEvidenceBase {
	schema_version: "qa-evidence/v1";
}

export interface QaEvidenceV2 extends QaEvidenceBase {
	schema_version: "qa-evidence/v2";
	implementation_heads: Record<string, RevisionRepository>;
}

export type QaEvidenceRecord = QaEvidenceV1 | QaEvidenceV2;

export function readVerifiedImplementationHead(taskDir: string): string {
	const revisionSet = readVerifiedRevisionSet(taskDir);
	return revisionSet.repositories[revisionSet.primary_repo].head;
}

function replaceQaSection(content: string, evidence: QaEvidenceRecord): string {
	const sources = JSON.stringify(evidence.issue_sources ?? []);
	const heads =
		evidence.schema_version === "qa-evidence/v2"
			? `\nimplementation_heads: ${JSON.stringify(evidence.implementation_heads)}`
			: "";
	const section = `## QA Evidence\n\n\`\`\`yaml\nschema_version: ${evidence.schema_version}\nrun_id: ${evidence.run_id}\nimplementation_head: ${evidence.implementation_head}${heads}\nverdict: ${evidence.verdict}\ndecision: ${evidence.decision}\ntotal_services: ${evidence.total_services}\ncompleted: ${evidence.completed}\nfailed: ${evidence.failed}\nissue_sources: ${sources}\nrecorded_at: ${evidence.recorded_at}\n\`\`\``;
	const start = content.indexOf("## QA Evidence\n");
	if (start < 0) return `${content.trimEnd()}\n\n${section}\n`;
	const next = content.indexOf("\n## ", start + "## QA Evidence\n".length);
	const before = content.slice(0, start).trimEnd();
	const after = next < 0 ? "" : content.slice(next + 1).trimStart();
	return `${before}\n\n${section}${after ? `\n\n${after}` : "\n"}`;
}

export function recordQaEvidence(
	taskDir: string,
	evidence: QaEvidenceRecord,
): void {
	const verification = join(taskDir, "verification.md");
	const content = existsSync(verification)
		? readFileSync(verification, "utf-8")
		: "# Verification\n";
	const temp = `${verification}.${process.pid}.tmp`;
	try {
		writeFileSync(temp, replaceQaSection(content, evidence));
		renameSync(temp, verification);
	} catch (error) {
		rmSync(temp, { force: true });
		throw error;
	}
	appendTaskTrace(join(taskDir, "trace.jsonl"), {
		ts: evidence.recorded_at,
		phase: "qa",
		event: evidence.decision === "none" ? "qa:result" : "qa:decision",
		detail: evidence.verdict,
		ref: evidence.run_id,
		verdict: evidence.verdict,
		decision: evidence.decision,
		implementation_head: evidence.implementation_head,
		issue_sources: evidence.issue_sources ?? [],
	});
}

function parseQaFields(section: string): Record<string, string> {
	return Object.fromEntries(
		section.split("\n").map((line) => {
			const separator = line.indexOf(":");
			return [line.slice(0, separator), line.slice(separator + 1).trimStart()];
		}),
	);
}

function sameRepositories(
	left: Record<string, RevisionRepository>,
	right: Record<string, RevisionRepository>,
): boolean {
	const entries = (repositories: Record<string, RevisionRepository>) =>
		Object.entries(repositories)
			.map(([id, repository]) => [id, repository.path, repository.head])
			.sort(([leftId], [rightId]) => leftId.localeCompare(rightId));
	return JSON.stringify(entries(left)) === JSON.stringify(entries(right));
}

function matchesRevision(
	fields: Record<string, string>,
	revision: RevisionSet,
	implementationHeads?: Record<string, RevisionRepository>,
): boolean {
	if (implementationHeads)
		return sameRepositories(implementationHeads, revision.repositories);
	const repositories = Object.entries(revision.repositories);
	return (
		repositories.length === 1 &&
		revision.primary_repo === "primary" &&
		repositories[0][1].path === "." &&
		fields.implementation_head === repositories[0][1].head
	);
}

export function readLatestQaEvidence(
	taskDir: string,
	revision?: string | RevisionSet,
): QaEvidenceRecord | null {
	const verification = join(taskDir, "verification.md");
	if (!existsSync(verification)) return null;
	const section = readFileSync(verification, "utf-8").match(
		/^## QA Evidence\n\n```yaml\n([\s\S]*?)\n```/m,
	)?.[1];
	if (!section) return null;
	const fields = parseQaFields(section);
	if (
		fields.schema_version !== "qa-evidence/v1" &&
		fields.schema_version !== "qa-evidence/v2"
	)
		return null;
	const implementationHeads = fields.implementation_heads
		? (JSON.parse(fields.implementation_heads) as Record<
				string,
				RevisionRepository
			>)
		: undefined;
	if (typeof revision === "string" && fields.implementation_head !== revision)
		return null;
	if (
		typeof revision === "object" &&
		!matchesRevision(fields, revision, implementationHeads)
	)
		return null;
	const base = {
		run_id: fields.run_id,
		implementation_head: fields.implementation_head,
		verdict: fields.verdict as QaVerdict,
		decision: fields.decision as QaDecision,
		total_services: Number(fields.total_services),
		completed: Number(fields.completed),
		failed: Number(fields.failed),
		issue_sources: fields.issue_sources
			? (JSON.parse(fields.issue_sources) as QaIssueSourceRef[])
			: [],
		recorded_at: fields.recorded_at,
	};
	return fields.schema_version === "qa-evidence/v2" && implementationHeads
		? {
				schema_version: "qa-evidence/v2",
				...base,
				implementation_heads: implementationHeads,
			}
		: { schema_version: "qa-evidence/v1", ...base };
}

export function captureQaIssueSources(
	taskDir: string,
	results: Array<{ name: string; output_file?: string }>,
): QaIssueSourceRef[] {
	const taskRoot = resolve(taskDir);
	return results.flatMap((result) => {
		if (!result.output_file) return [];
		const absolutePath = resolve(result.output_file);
		const relativePath = relative(taskRoot, absolutePath);
		if (
			!relativePath ||
			relativePath === ".." ||
			relativePath.startsWith(`..${sep}`) ||
			isAbsolute(relativePath) ||
			!existsSync(absolutePath)
		)
			return [];
		return [
			{
				service: result.name,
				path: relativePath.split(sep).join("/"),
				sha256: createHash("sha256")
					.update(readFileSync(absolutePath))
					.digest("hex"),
			},
		];
	});
}

export function resolveQaIssueSources(
	taskDir: string,
	revision: string | RevisionSet,
): ResolvedQaIssueSource[] {
	const evidence = readLatestQaEvidence(taskDir, revision);
	const implementationHead =
		typeof revision === "string"
			? revision
			: revision.repositories[revision.primary_repo].head;
	if (!evidence || evidence.decision !== "fix")
		throw new Error("No QA fix evidence for the current revision");
	const tracePath = join(taskDir, "trace.jsonl");
	const events = existsSync(tracePath)
		? readFileSync(tracePath, "utf-8")
				.trim()
				.split("\n")
				.filter(Boolean)
				.map((line) => JSON.parse(line) as Record<string, unknown>)
		: [];
	let resultEvent: Record<string, unknown> | undefined;
	for (let index = events.length - 1; index >= 0; index--) {
		const event = events[index];
		if (
			event.event === "qa:result" &&
			event.ref === evidence.run_id &&
			event.implementation_head === implementationHead
		) {
			resultEvent = event;
			break;
		}
	}
	if (!resultEvent)
		throw new Error("QA result trace does not match persisted run/revision");
	const sources = evidence.issue_sources ?? [];
	if (
		JSON.stringify(resultEvent.issue_sources ?? []) !== JSON.stringify(sources)
	)
		throw new Error("QA issue source references do not match the result trace");
	if (sources.length === 0)
		throw new Error("Current QA run has no verifiable issue source");
	return sources.map((source) => {
		const absolutePath = resolve(taskDir, ...source.path.split("/"));
		const relativePath = relative(resolve(taskDir), absolutePath);
		if (
			relativePath === ".." ||
			relativePath.startsWith(`..${sep}`) ||
			isAbsolute(relativePath) ||
			!existsSync(absolutePath)
		)
			throw new Error(
				"QA issue source is missing or outside the task directory",
			);
		const digest = createHash("sha256")
			.update(readFileSync(absolutePath))
			.digest("hex");
		if (digest !== source.sha256)
			throw new Error("QA issue source digest mismatch");
		return { ...source, absolute_path: absolutePath };
	});
}

export function createQaEvidence(
	revision: string | RevisionSet,
	verdict: QaVerdict,
	counts: {
		total: number;
		completed: number;
		failed: number;
		issueSources?: QaIssueSourceRef[];
	},
): QaEvidenceRecord {
	const implementationHead =
		typeof revision === "string"
			? revision
			: revision.repositories[revision.primary_repo].head;
	if (typeof revision !== "string") {
		return {
			schema_version: "qa-evidence/v2",
			run_id: `qa_${Date.now()}`,
			implementation_head: implementationHead,
			implementation_heads: revision.repositories,
			verdict,
			decision: "none",
			total_services: counts.total,
			completed: counts.completed,
			failed: counts.failed,
			issue_sources: counts.issueSources ?? [],
			recorded_at: new Date().toISOString(),
		};
	}
	return {
		schema_version: "qa-evidence/v1",
		run_id: `qa_${Date.now()}`,
		implementation_head: implementationHead,
		verdict,
		decision: "none",
		total_services: counts.total,
		completed: counts.completed,
		failed: counts.failed,
		issue_sources: counts.issueSources ?? [],
		recorded_at: new Date().toISOString(),
	};
}
