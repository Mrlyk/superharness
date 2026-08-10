import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	type RevisionSet,
	readVerifiedRevisionSet,
} from "../utils/revision-set.js";
import { isTaskNotificationDetail } from "../utils/task-notification.js";
import type { TelemetryCoverageConfig } from "./config.js";
import {
	incrementalCoverage,
	lcovTotalCoverage,
	parseLcov,
} from "./coverage.js";
import { summarizeTaskPerformance } from "./performance.js";
import { type TraceEvent, deriveQualityFields } from "./snapshot-quality.js";
import type { TelemetryRequirementRecord } from "./wire.js";

// TS 化自 skills/delivery/to-coder/scripts/collect-metrics.mjs 的核心算法，
// 常量与切段规则须与该脚本保持一致（防漂移护栏见 snapshot.test.ts 双跑对齐用例）。
const GAP_THRESHOLD_MS = 30 * 60 * 1000;
const DISPATCH_SPAN_CAP_MS = 3 * 60 * 60 * 1000;
const DISPATCH_EVENTS = new Set(["implement:start", "task-reviewer:start"]);
const CONCURRENCY_EVENT_FIELDS = [
	"ts",
	"phase",
	"event",
	"task",
	"round",
	"ref",
	"from",
	"to",
	"target",
	"provider",
	"verdict",
	"decision",
	"durationMs",
	"shard_id",
	"fix_group",
	"repository",
	"profile",
	"taskId",
	"status",
] as const;

interface TaskItem {
	id?: number;
	name?: string;
	status?: string;
	commit?: string;
}

interface TaskJson {
	name?: string;
	title?: string;
	profile?: string;
	phase?: string;
	completed_at?: string;
	implementation?: { base_sha?: string };
	tasks?: TaskItem[];
	created_at?: string;
	updated_at?: string;
}

interface TimelineEvent {
	epoch: number;
	ts: string;
	type: "meta" | "commit" | "dispatch" | "normal";
	event?: string;
	phase?: string;
	from?: string;
	to?: string;
	sha?: string;
}

interface CommitEntry {
	sha: string;
	ts: string;
	epoch: number;
	parentCount: number;
}

function git(repoDir: string, args: string[]): string {
	return execFileSync("git", ["-C", repoDir, ...args], { encoding: "utf-8" });
}

function tryGit(repoDir: string, args: string[]): string | null {
	try {
		return git(repoDir, args);
	} catch {
		return null;
	}
}

function epochOf(ts: string): number | null {
	const ms = Date.parse(ts);
	return Number.isNaN(ms) ? null : ms;
}

function numstat(
	repoDir: string,
	args: string[],
): { insertions: number; deletions: number; files: number } {
	// 文档行数不参与代码量与 size 分档（方案文档动辄数百行，会虚增档位）
	const out = git(repoDir, [
		...args,
		"--",
		".",
		":(exclude).superharness",
		":(exclude)*.md",
		":(exclude)*.mdx",
	]).trim();
	let insertions = 0;
	let deletions = 0;
	let files = 0;
	if (!out) return { insertions, deletions, files };
	for (const line of out.split("\n")) {
		if (!line.trim()) continue;
		const [ins, del, file] = line.split("\t");
		if (!file) continue;
		files++;
		if (ins !== "-") insertions += Number(ins);
		if (del !== "-") deletions += Number(del);
	}
	return { insertions, deletions, files };
}

function commitLog(repoDir: string, base: string, head: string): CommitEntry[] {
	const out = git(repoDir, [
		"log",
		`${base}..${head}`,
		"--format=%H %cI %P",
	]).trim();
	if (!out) return [];
	const entries: CommitEntry[] = [];
	for (const line of out.split("\n")) {
		const [sha, ts, ...parents] = line.split(" ");
		const epoch = sha && ts ? epochOf(ts) : null;
		if (sha && ts && epoch !== null) {
			entries.push({ sha, ts, epoch, parentCount: parents.length });
		}
	}
	return entries;
}

/** 读取 taskDir/trace.jsonl 中含 ts+event 的合法行，按 ts 升序排列。 */
function loadTraceEvents(taskDir: string): TraceEvent[] {
	const tracePath = join(taskDir, "trace.jsonl");
	if (!existsSync(tracePath)) return [];
	const events: TraceEvent[] = [];
	for (const line of readFileSync(tracePath, "utf-8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const parsed = JSON.parse(line);
			if (
				parsed &&
				typeof parsed.ts === "string" &&
				typeof parsed.event === "string"
			) {
				events.push(parsed as TraceEvent);
			}
		} catch {
			// 跳过无法解析的行，与 collect-metrics.mjs 行为一致。
		}
	}
	events.sort((a, b) => (epochOf(a.ts) ?? 0) - (epochOf(b.ts) ?? 0));
	return events;
}

/** verification.md 的 Verified Implementation HEAD → 末条已完成任务项 commit → repo HEAD。 */
function resolveHead(input: {
	taskDir: string;
	task: TaskJson;
	repoDir: string;
}): string {
	const verificationPath = join(input.taskDir, "verification.md");
	if (existsSync(verificationPath)) {
		const text = readFileSync(verificationPath, "utf-8");
		const match = text.match(
			/Verified Implementation HEAD[:：]\s*([0-9a-f]{7,40})/,
		);
		if (match) {
			const full = tryGit(input.repoDir, ["rev-parse", match[1] as string]);
			return full ? full.trim() : (match[1] as string);
		}
	}
	const items = input.task.tasks ?? [];
	for (let i = items.length - 1; i >= 0; i--) {
		const commit = items[i]?.commit;
		if (commit) return commit;
	}
	return git(input.repoDir, ["rev-parse", "HEAD"]).trim();
}

function buildTimeline(input: {
	task: TaskJson;
	commits: CommitEntry[];
	traceEvents: TraceEvent[];
}): TimelineEvent[] {
	const events: TimelineEvent[] = [];
	for (const key of ["created_at", "updated_at", "completed_at"] as const) {
		const ts = input.task[key];
		if (typeof ts !== "string") continue;
		const epoch = epochOf(ts);
		if (epoch !== null) events.push({ epoch, ts, type: "meta" });
	}
	for (const c of input.commits) {
		events.push({ epoch: c.epoch, ts: c.ts, type: "commit", sha: c.sha });
	}
	for (const e of input.traceEvents) {
		const epoch = epochOf(e.ts);
		if (epoch === null) continue;
		events.push({
			epoch,
			ts: e.ts,
			type: DISPATCH_EVENTS.has(e.event) ? "dispatch" : "normal",
			event: e.event,
			phase: e.phase,
			from: e.from,
			to: e.to,
		});
	}
	events.sort((a, b) => a.epoch - b.epoch);
	return events;
}

function activeMs(segment: TimelineEvent[]): number {
	let total = 0;
	for (let i = 0; i + 1 < segment.length; i++) {
		const left = segment[i] as TimelineEvent;
		const right = segment[i + 1] as TimelineEvent;
		const gap = right.epoch - left.epoch;
		if (gap <= 0) continue;
		if (left.type === "dispatch") {
			total += gap > DISPATCH_SPAN_CAP_MS ? DISPATCH_SPAN_CAP_MS : gap;
		} else if (gap <= GAP_THRESHOLD_MS) {
			total += gap;
		}
	}
	return total;
}

function toMinutes(ms: number): number {
	return Math.round(ms / 60000);
}

function phaseMinutes(timeline: TimelineEvent[]): Record<string, number> {
	const buckets: Record<string, number> = {
		plan: 0,
		implement: 0,
		check: 0,
		qa: 0,
	};
	if (timeline.length === 0) return buckets;

	const workflowStart = timeline.find(
		(e) =>
			e.type !== "meta" && e.type !== "commit" && e.event === "workflow:start",
	);
	let currentPhase = workflowStart ? workflowStart.phase : timeline[0]?.phase;

	let segmentStart = 0;
	for (let i = 0; i < timeline.length; i++) {
		const e = timeline[i] as TimelineEvent;
		if (e.type === "normal" && e.event === "task:transition") {
			const ms = activeMs(timeline.slice(segmentStart, i + 1));
			if (currentPhase && buckets[currentPhase] !== undefined) {
				buckets[currentPhase] += ms;
			}
			currentPhase = e.to;
			segmentStart = i;
		}
	}
	const ms = activeMs(timeline.slice(segmentStart));
	if (currentPhase && buckets[currentPhase] !== undefined) {
		buckets[currentPhase] += ms;
	}
	return buckets;
}

function countPhaseEvents(traceEvents: TraceEvent[]): {
	clarifications: number;
	reworkTotal: number;
} {
	const workflowStart = traceEvents.find((e) => e.event === "workflow:start");
	let currentPhase = workflowStart
		? workflowStart.phase
		: traceEvents[0]?.phase;

	let clarifications = 0;
	let userRequested = 0;
	let reviewLoops = 0;
	let qaLoops = 0;

	for (const e of traceEvents) {
		if (e.event === "user:prompt" && !isTaskNotificationDetail(e.detail)) {
			if (currentPhase === "plan") clarifications++;
			else if (
				currentPhase === "implement" ||
				currentPhase === "check" ||
				currentPhase === "qa"
			) {
				userRequested++;
			}
		} else if (e.event === "task:transition") {
			if (e.from === "check" && e.to === "implement") reviewLoops++;
			if (e.from === "qa" && e.to === "implement") qaLoops++;
			currentPhase = e.to;
		}
	}

	return { clarifications, reworkTotal: userRequested + reviewLoops + qaLoops };
}

function resolveTaskItemsDone(items: TaskItem[]): number {
	return items.filter((i) => i.status === "completed").length;
}

function resolveStartedAt(traceEvents: TraceEvent[]): string | undefined {
	return traceEvents.find((e) => e.event === "workflow:start")?.ts;
}

/** 最后一条 to==="complete" 的 task:transition 时间；无则退回 task.json 的 completed_at。 */
function resolveFinishedAt(
	traceEvents: TraceEvent[],
	task: TaskJson,
): string | undefined {
	for (let i = traceEvents.length - 1; i >= 0; i--) {
		const e = traceEvents[i] as TraceEvent;
		if (e.event === "task:transition" && e.to === "complete") return e.ts;
	}
	return task.completed_at;
}

function resolveWallMinutes(
	startedAt?: string,
	finishedAt?: string,
): number | undefined {
	if (!startedAt || !finishedAt) return undefined;
	const start = epochOf(startedAt);
	const end = epochOf(finishedAt);
	if (start === null || end === null || end < start) return undefined;
	return toMinutes(end - start);
}

function resolveCoverageFields(input: {
	repoDir: string;
	baseSha: string | null;
	headSha: string;
	coverage?: TelemetryCoverageConfig;
}): { coverage_total?: number; coverage_incremental?: number } {
	if (!input.coverage) return {};
	const lcovPath = join(input.repoDir, input.coverage.lcovPath);
	const coverage_total = lcovTotalCoverage(lcovPath) ?? undefined;
	if (!input.baseSha) return { coverage_total };
	const covered = parseLcov(lcovPath, input.repoDir);
	const coverage_incremental =
		incrementalCoverage({
			repoDir: input.repoDir,
			baseSha: input.baseSha,
			headSha: input.headSha,
			covered,
		}) ?? undefined;
	return { coverage_total, coverage_incremental };
}

/** 组装完整 to-coder-metrics/1 形状供 metrics_json 落地，字段与 collect-metrics.mjs 输出对齐。 */
function buildMetricsJson(input: {
	task: TaskJson;
	base: string | null;
	head: string;
	totals: {
		active_minutes: number;
		phase_minutes: Record<string, number>;
		insertions: number | null;
		deletions: number | null;
		files_changed: number | null;
		commits: number | null;
		task_items: number;
		clarifications: number;
		rework: number;
	};
	performance: ReturnType<typeof summarizeTaskPerformance>;
	revisionSet: RevisionSet | null;
	concurrencyEvents: Array<Record<string, unknown>>;
}): Record<string, unknown> {
	return {
		schema: "to-coder-metrics/1",
		task: {
			id: input.task.name ?? null,
			title: input.task.title ?? null,
			profile: input.task.profile ?? null,
			base_sha: input.base,
			head_sha: input.head,
		},
		totals: input.totals,
		performance: input.performance,
		revision_set: input.revisionSet,
		concurrency_events: input.concurrencyEvents,
		size_rule_input: {
			insertions: input.totals.insertions,
			task_items: input.totals.task_items,
		},
	};
}

function readRevisionSet(taskDir: string): RevisionSet | null {
	try {
		return readVerifiedRevisionSet(taskDir);
	} catch {
		return null;
	}
}

function concurrentTraceEvents(
	events: TraceEvent[],
): Array<Record<string, unknown>> {
	return events.flatMap((event) => {
		const scoped = event as TraceEvent &
			Record<string, unknown> & {
				shard_id?: string;
				repository?: string;
			};
		if (scoped.shard_id !== undefined || scoped.repository !== undefined) {
			return [
				Object.fromEntries(
					CONCURRENCY_EVENT_FIELDS.flatMap((field) =>
						scoped[field] === undefined ? [] : [[field, scoped[field]]],
					),
				),
			];
		}
		return [];
	});
}

/**
 * 对 phase="complete" 的任务目录产出需求快照（对齐 collect-metrics.mjs 的核心指标 + 质量字段 + coverage）。
 * task.json 缺失、解析失败、或 phase !== "complete" 均返回 null。
 */
export function collectRequirementSnapshot(input: {
	projectDir: string;
	taskDir: string;
	coverage?: TelemetryCoverageConfig;
	taskOverride?: Partial<TaskJson>;
	additionalTraceEvents?: TraceEvent[];
}): TelemetryRequirementRecord | null {
	const taskJsonPath = join(input.taskDir, "task.json");
	if (!existsSync(taskJsonPath)) return null;

	let task: TaskJson;
	try {
		task = JSON.parse(readFileSync(taskJsonPath, "utf-8")) as TaskJson;
	} catch {
		return null;
	}
	task = { ...task, ...input.taskOverride };
	if (task.phase !== "complete") return null;

	const traceEvents = [
		...loadTraceEvents(input.taskDir),
		...(input.additionalTraceEvents ?? []),
	];
	const repoDir = input.projectDir;
	const base = task.implementation?.base_sha ?? null;
	const head = resolveHead({ taskDir: input.taskDir, task, repoDir });
	const commits = base ? commitLog(repoDir, base, head) : [];
	const timeline = buildTimeline({ task, commits, traceEvents });

	const totalActiveMs = activeMs(timeline);
	const buckets = phaseMinutes(timeline);
	// 各 phase 桶统一 ms→分钟，供顶层字段与 metrics_json.totals 共用（对齐 collect-metrics.mjs 输出单位）。
	const phaseMinutesRecord = {
		plan: toMinutes(buckets.plan ?? 0),
		implement: toMinutes(buckets.implement ?? 0),
		check: toMinutes(buckets.check ?? 0),
		qa: toMinutes(buckets.qa ?? 0),
	};
	const counts = countPhaseEvents(traceEvents);
	const items = task.tasks ?? [];
	const totalsNumstat = base
		? numstat(repoDir, ["diff", "--numstat", `${base}..${head}`])
		: null;
	const commitCount = base
		? Number(git(repoDir, ["rev-list", "--count", `${base}..${head}`]).trim())
		: null;

	const startedAt = resolveStartedAt(traceEvents);
	const finishedAt = resolveFinishedAt(traceEvents, task);
	const quality = deriveQualityFields(traceEvents, input.taskDir);
	const performance = summarizeTaskPerformance(traceEvents);
	const revisionSet = readRevisionSet(input.taskDir);
	const coverageFields = resolveCoverageFields({
		repoDir,
		baseSha: base,
		headSha: head,
		coverage: input.coverage,
	});

	// tokens_* / chars_* 字段刻意不在快照侧填充：本地无可靠的 per-requirement
	// token 归因，伪造会污染看板。后续迭代由服务端按 sh_sessions.task_id 聚合补齐；
	// 看板对缺失值渲染 "—"（见 superharness-doc formatTokensOrChars）。
	const record: TelemetryRequirementRecord = {
		task_id: task.name ?? "",
		status: "finished",
		active_minutes: toMinutes(totalActiveMs),
		phase_minutes: phaseMinutesRecord,
		task_items: items.length,
		task_items_done: resolveTaskItemsDone(items),
		clarifications: counts.clarifications,
		rework: counts.reworkTotal,
		...quality,
		...coverageFields,
		metrics_json: buildMetricsJson({
			task,
			base,
			head,
			totals: {
				active_minutes: toMinutes(totalActiveMs),
				phase_minutes: phaseMinutesRecord,
				insertions: totalsNumstat?.insertions ?? null,
				deletions: totalsNumstat?.deletions ?? null,
				files_changed: totalsNumstat?.files ?? null,
				commits: commitCount,
				task_items: items.length,
				clarifications: counts.clarifications,
				rework: counts.reworkTotal,
			},
			performance,
			revisionSet,
			concurrencyEvents: concurrentTraceEvents(traceEvents),
		}),
	};
	if (task.title) record.title = task.title;
	if (task.profile) record.profile = task.profile;
	if (startedAt) record.started_at = startedAt;
	if (finishedAt) record.finished_at = finishedAt;
	const wallMinutes = resolveWallMinutes(startedAt, finishedAt);
	if (wallMinutes !== undefined) record.wall_minutes = wallMinutes;
	if (totalsNumstat) {
		record.insertions = totalsNumstat.insertions;
		record.deletions = totalsNumstat.deletions;
		record.files_changed = totalsNumstat.files;
	}
	if (commitCount !== null) record.commits = commitCount;

	return record;
}
