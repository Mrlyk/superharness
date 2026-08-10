import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	captureQaIssueSources,
	createQaEvidence,
	readLatestQaEvidence,
	readVerifiedImplementationHead,
	recordQaEvidence,
	resolveQaIssueSources,
} from "../../../src/utils/qa-evidence.js";
import type { RevisionSet } from "../../../src/utils/revision-set.js";

const TMP_DIR = join(__dirname, "__qa_evidence_tmp__");
const HEAD = "d".repeat(40);
const backendHead = "e".repeat(40);

beforeEach(() => mkdirSync(TMP_DIR, { recursive: true }));
afterEach(() => rmSync(TMP_DIR, { recursive: true, force: true }));

describe("QA evidence", () => {
	it("binds the latest persisted summary to the verified implementation head", () => {
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${HEAD}\n`,
		);
		writeFileSync(join(TMP_DIR, "trace.jsonl"), "");
		expect(readVerifiedImplementationHead(TMP_DIR)).toBe(HEAD);
		recordQaEvidence(TMP_DIR, {
			schema_version: "qa-evidence/v1",
			run_id: "qa_1",
			implementation_head: HEAD,
			verdict: "fail",
			decision: "none",
			total_services: 1,
			completed: 1,
			failed: 1,
			recorded_at: "2026-07-29T00:00:00.000Z",
		});
		expect(readLatestQaEvidence(TMP_DIR, HEAD)).toMatchObject({
			run_id: "qa_1",
			verdict: "fail",
		});
		expect(
			readLatestQaEvidence(TMP_DIR, {
				primary_repo: "primary",
				repositories: { primary: { path: ".", head: HEAD } },
			}),
		).toMatchObject({ schema_version: "qa-evidence/v1" });
		expect(readLatestQaEvidence(TMP_DIR, "e".repeat(40))).toBeNull();
		expect(readFileSync(join(TMP_DIR, "trace.jsonl"), "utf-8")).toContain(
			'"event":"qa:result"',
		);
	});

	it("persists v2 QA evidence only for the complete revision set", () => {
		const revisionSet: RevisionSet = {
			primary_repo: "primary",
			repositories: {
				backend: { path: "../backend", head: backendHead },
				primary: { path: ".", head: HEAD },
			},
		};
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${HEAD}\n`,
		);
		writeFileSync(join(TMP_DIR, "trace.jsonl"), "");
		recordQaEvidence(TMP_DIR, {
			schema_version: "qa-evidence/v2",
			run_id: "qa_multi",
			implementation_head: HEAD,
			implementation_heads: revisionSet.repositories,
			verdict: "fail",
			decision: "none",
			total_services: 1,
			completed: 1,
			failed: 1,
			recorded_at: "2026-08-03T00:00:00.000Z",
		});

		expect(readLatestQaEvidence(TMP_DIR, revisionSet)).toMatchObject({
			schema_version: "qa-evidence/v2",
			run_id: "qa_multi",
		});
		expect(
			readLatestQaEvidence(TMP_DIR, {
				...revisionSet,
				repositories: {
					...revisionSet.repositories,
					backend: { path: "../backend", head: "f".repeat(40) },
				},
			}),
		).toBeNull();
		expect(
			createQaEvidence(revisionSet, "pass", {
				total: 1,
				completed: 1,
				failed: 0,
			}),
		).toMatchObject({
			schema_version: "qa-evidence/v2",
			implementation_heads: revisionSet.repositories,
		});
	});

	it("recovers only the original issue source bound to the fix run and revision", () => {
		const source = join(TMP_DIR, "evals", "run_current", "qa-issues.json");
		mkdirSync(join(TMP_DIR, "evals", "run_current"), { recursive: true });
		writeFileSync(
			source,
			JSON.stringify({
				issues: [{ id: "Q1", message: "private issue detail" }],
			}),
		);
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${HEAD}\n`,
		);
		writeFileSync(join(TMP_DIR, "trace.jsonl"), "");
		const issueSources = captureQaIssueSources(TMP_DIR, [
			{ name: "e2e-verify", output_file: source },
		]);
		const result = {
			schema_version: "qa-evidence/v1" as const,
			run_id: "qa_current",
			implementation_head: HEAD,
			verdict: "fail" as const,
			decision: "none" as const,
			total_services: 1,
			completed: 1,
			failed: 1,
			issue_sources: issueSources,
			recorded_at: "2026-07-29T00:00:00.000Z",
		};
		recordQaEvidence(TMP_DIR, result);
		recordQaEvidence(TMP_DIR, {
			...result,
			decision: "fix",
			recorded_at: "2026-07-29T00:01:00.000Z",
		});
		const stale = join(TMP_DIR, "evals", "run_newer", "qa-issues.json");
		mkdirSync(join(TMP_DIR, "evals", "run_newer"), { recursive: true });
		writeFileSync(stale, JSON.stringify({ issues: [{ id: "STALE" }] }));

		expect(resolveQaIssueSources(TMP_DIR, HEAD)).toEqual([
			{
				...issueSources[0],
				absolute_path: source,
			},
		]);
		const verification = readFileSync(
			join(TMP_DIR, "verification.md"),
			"utf-8",
		);
		const persisted = `${verification}${readFileSync(
			join(TMP_DIR, "trace.jsonl"),
			"utf-8",
		)}`;
		expect(verification.match(/schema_version: qa-evidence\/v1/g)).toHaveLength(
			1,
		);
		expect(persisted).not.toContain("private issue detail");
		expect(persisted).toContain("evals/run_current/qa-issues.json");
		expect(existsSync(join(TMP_DIR, "qa-summary.json"))).toBe(false);
	});

	it("rejects a recovered issue source whose content no longer matches the run", () => {
		const source = join(TMP_DIR, "qa-results-check.json");
		writeFileSync(source, JSON.stringify({ issues: [{ id: "Q1" }] }));
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`- Verified Implementation HEAD: ${HEAD}\n`,
		);
		writeFileSync(join(TMP_DIR, "trace.jsonl"), "");
		const issueSources = captureQaIssueSources(TMP_DIR, [
			{ name: "check", output_file: source },
		]);
		const result = {
			schema_version: "qa-evidence/v1" as const,
			run_id: "qa_tampered",
			implementation_head: HEAD,
			verdict: "fail" as const,
			decision: "none" as const,
			total_services: 1,
			completed: 1,
			failed: 1,
			issue_sources: issueSources,
			recorded_at: "2026-07-29T00:00:00.000Z",
		};
		recordQaEvidence(TMP_DIR, result);
		recordQaEvidence(TMP_DIR, {
			...result,
			decision: "fix",
			recorded_at: "2026-07-29T00:01:00.000Z",
		});
		writeFileSync(source, JSON.stringify({ issues: [{ id: "OTHER" }] }));

		expect(() => resolveQaIssueSources(TMP_DIR, HEAD)).toThrow(
			"QA issue source digest mismatch",
		);
	});
});
