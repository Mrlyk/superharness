import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** trace.jsonl 单行事件推导质量字段所需的最小字段集合。 */
export interface TraceEvent {
	ts: string;
	event: string;
	phase?: string;
	from?: string;
	to?: string;
	verdict?: string;
	detail?: string;
	round?: number;
	status?: string;
}

export interface QualityFields {
	first_pass?: boolean;
	review_rounds?: number;
	review_fail_count?: number;
	qa_issues?: number;
	e2e_outcome?: string;
}

/** 首条 qa:result 的 verdict === "pass" 即一次过；无 qa:result 事件返回 undefined。 */
function deriveFirstPass(events: TraceEvent[]): boolean | undefined {
	const first = events.find((e) => e.event === "qa:result");
	if (!first) return undefined;
	return first.verdict === "pass";
}

/** review_rounds = review:verdict 事件条数；review_fail_count = verdict !== APPROVED 的条数。 */
function deriveReviewFields(events: TraceEvent[]): {
	review_rounds?: number;
	review_fail_count?: number;
} {
	const reviews = events.filter((e) => e.event === "review:verdict");
	if (reviews.length === 0) return {};
	const failCount = reviews.filter((e) => e.verdict !== "APPROVED").length;
	return { review_rounds: reviews.length, review_fail_count: failCount };
}

/** qa-issues.json 数组长度；文件缺失或非数组返回 undefined。 */
function deriveQaIssues(taskDir: string): number | undefined {
	const issuesPath = join(taskDir, "qa-issues.json");
	if (!existsSync(issuesPath)) return undefined;
	try {
		const parsed = JSON.parse(readFileSync(issuesPath, "utf-8"));
		return Array.isArray(parsed) ? parsed.length : undefined;
	} catch {
		return undefined;
	}
}

/** trace 最末一条 e2e:gate-passed/e2e:skipped 事件映射为 passed/skipped；无则 undefined。 */
function deriveE2eOutcome(events: TraceEvent[]): string | undefined {
	for (let i = events.length - 1; i >= 0; i--) {
		const event = events[i] as TraceEvent;
		if (event.event === "e2e:gate-passed") return "passed";
		if (event.event === "e2e:skipped") return "skipped";
	}
	return undefined;
}

/**
 * 从 trace 事件（需已按 ts 升序排列）与 taskDir 产物推导质量字段：
 * first_pass / review_rounds / review_fail_count / qa_issues / e2e_outcome。
 */
export function deriveQualityFields(
	events: TraceEvent[],
	taskDir: string,
): QualityFields {
	return {
		first_pass: deriveFirstPass(events),
		...deriveReviewFields(events),
		qa_issues: deriveQaIssues(taskDir),
		e2e_outcome: deriveE2eOutcome(events),
	};
}
