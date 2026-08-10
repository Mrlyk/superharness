import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import pc from "picocolors";
import { resolveActiveTask } from "../hooks/shared.js";
import { readCurrentReviewState } from "../review/ledger.js";
import { summarizeTaskPerformance } from "../telemetry/performance.js";
import { log, logError, logWarn } from "../utils/log.js";
import { parseTaskNotification } from "../utils/task-notification.js";

export interface TraceEvent {
	ts: string;
	phase: string;
	event: string;
	detail: string;
	task?: number;
	round?: number;
	ref?: string;
	target?: string;
	provider?: string;
	verdict?: string;
	reason?: string;
	durationMs?: number;
	status?: string;
	taskId?: string;
	shard_id?: string;
	fix_group?: string;
	repository?: string;
}

function readTraceEvents(tracePath: string): TraceEvent[] {
	if (!existsSync(tracePath)) return [];
	const content = readFileSync(tracePath, "utf-8");
	return content
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => {
			try {
				return JSON.parse(line) as TraceEvent;
			} catch {
				return null;
			}
		})
		.filter((e): e is TraceEvent => e !== null);
}

function findTaskDir(taskArg?: string): string | null {
	const shDir = join(process.cwd(), ".superharness", "tasks");
	if (!existsSync(shDir)) return null;

	if (taskArg) {
		// 直接路径
		if (existsSync(join(taskArg, "trace.jsonl"))) return taskArg;
		// 相对 .superharness/tasks/ 的路径
		const relative = join(shDir, taskArg);
		if (existsSync(join(relative, "trace.jsonl"))) return relative;
		return null;
	}

	// 活动任务优先（与 hooks 同一套扫描定位）
	const active = resolveActiveTask(process.cwd());
	if (active) {
		const activeDir = join(process.cwd(), active);
		if (existsSync(join(activeDir, "trace.jsonl"))) return activeDir;
	}

	// 查找最近一个带 trace.jsonl 的任务
	const dirs = readdirSync(shDir)
		.filter((d) => existsSync(join(shDir, d, "trace.jsonl")))
		.sort()
		.reverse();
	return dirs.length > 0 ? join(shDir, dirs[0]) : null;
}

export interface PhaseBoundaries {
	prdCreatedAt: string | null;
	planEnd: string | null;
}

interface TaskGroup {
	task: number;
	events: TraceEvent[];
}

export interface TraceTaskItem {
	id: number;
	status: string;
	result?: string;
}

function groupByTask(events: TraceEvent[]): {
	groups: TaskGroup[];
	ungrouped: TraceEvent[];
} {
	const byTask = new Map<number, TraceEvent[]>();
	const ungrouped: TraceEvent[] = [];
	for (const e of events) {
		if (typeof e.task === "number") {
			const list = byTask.get(e.task) ?? [];
			list.push(e);
			byTask.set(e.task, list);
		} else {
			ungrouped.push(e);
		}
	}
	const groups = [...byTask.entries()]
		.sort(([a], [b]) => a - b)
		.map(([task, list]) => ({ task, events: list }));
	return { groups, ungrouped };
}

function countBy(events: TraceEvent[], name: string): number {
	return events.filter((e) => e.event === name).length;
}

function reviewStatus(event: TraceEvent): string {
	if (event.status) return event.status.toUpperCase();
	if (event.verdict) return event.verdict;
	if (event.event === "review:failed") {
		return event.reason ? `FAILED (${event.reason})` : "FAILED";
	}
	if (event.event === "review:halted") {
		return event.reason ? `HALTED (${event.reason})` : "HALTED";
	}
	if (event.event === "review:resolved") return "RESOLVED";
	return "REQUESTED";
}

/** 按 PRD、Plan 分别显示最新的对抗审查状态。 */
export function buildReviewTraceSummary(events: TraceEvent[]): string[] {
	const reviews = new Map<
		string,
		{ provider?: string; round?: number; status: string }
	>();
	for (const event of events) {
		if (!event.event.startsWith("review:") || !event.target) continue;
		const previous = reviews.get(event.target);
		reviews.set(event.target, {
			provider: event.provider ?? previous?.provider,
			round: event.round ?? previous?.round,
			status: reviewStatus(event),
		});
	}

	const targetOrder = ["prd", "plan"];
	return [...reviews.entries()]
		.sort(([a], [b]) => {
			const aIndex = targetOrder.indexOf(a);
			const bIndex = targetOrder.indexOf(b);
			return (
				(aIndex < 0 ? targetOrder.length : aIndex) -
				(bIndex < 0 ? targetOrder.length : bIndex)
			);
		})
		.map(([target, review]) => {
			const label =
				target === "prd" ? "PRD" : target === "plan" ? "Plan" : target;
			return `  ${label}: provider=${review.provider ?? "unknown"} | round=${review.round ?? "?"} | status=${review.status}`;
		});
}

/** 结构化异常收集：verdict FAIL / BLOCKED / 返工轮 / unparsed / verdict 断档。 */
export function collectAnomalies(events: TraceEvent[]): string[] {
	const anomalies: string[] = [];
	const { groups } = groupByTask(events);

	for (const g of groups) {
		const label = `Task ${g.task}`;
		for (const e of g.events) {
			if (
				e.event === "implement:status" &&
				(e.detail === "BLOCKED" || e.detail === "NEEDS_CONTEXT")
			) {
				anomalies.push(`- ${label}: implementer ${e.detail}`);
			}
		}
		const implementRounds = countBy(g.events, "implement:start");
		if (implementRounds > 1) {
			anomalies.push(
				`- ${label}: ${implementRounds} implement rounds (rework)`,
			);
		}
		const reviewStarts = countBy(g.events, "task-reviewer:start");
		const verdicts =
			countBy(g.events, "task-reviewer:verdict") +
			countBy(g.events, "task-reviewer:verdict_unparsed");
		if (reviewStarts > verdicts) {
			anomalies.push(
				`- ${label}: ${reviewStarts - verdicts} 轮 review 的 verdict 缺失（断档）`,
			);
		}
	}

	for (const [index, e] of events.entries()) {
		if (e.event === "task-reviewer:verdict") {
			const status = e.status?.toUpperCase();
			const failed = status ? status !== "PASS" : e.detail.includes("FAIL");
			if (failed) {
				const label =
					e.task === undefined ? "Whole-task reviewer" : `Task ${e.task}`;
				anomalies.push(
					`- ${label} round ${e.round ?? "?"}: ${status ?? e.detail}${status && e.detail !== status ? ` — ${e.detail}` : ""}`,
				);
			}
		}
		const notification =
			e.event === "agent:notification"
				? { status: e.status, detail: e.detail }
				: e.event === "user:prompt"
					? parseTaskNotification(e.detail)
					: null;
		if (notification?.status?.toLowerCase() === "failed") {
			anomalies.push(`- Agent 通知失败: ${notification.detail}`);
		}
		if (e.event === "review:failed" || e.event === "review:halted") {
			const laterResolution = events
				.slice(index + 1)
				.some(
					(later) =>
						later.event === "review:resolved" && later.target === e.target,
				);
			if (e.event === "review:halted" && laterResolution) continue;
			const target =
				e.target === "prd" ? "PRD" : e.target === "plan" ? "Plan" : "Document";
			const reason =
				e.event === "review:halted" ||
				e.reason === "max-rounds" ||
				e.reason === "halted"
					? "三轮未收敛，等待用户裁决"
					: e.reason === "unparsed"
						? "输出无法解析"
						: e.reason === "invalid-output"
							? "输出无效"
							: e.reason === "provider-missing"
								? "reviewer 不可用"
								: e.reason === "invocation-failed" ||
										e.reason === "invocation_failed"
									? "调用失败"
									: "审查失败";
			const provider = e.provider ? ` (${e.provider})` : "";
			const detail = e.detail ? ` — ${e.detail}` : "";
			anomalies.push(
				`- ${target} review round ${e.round ?? "?"}${provider}: ${reason}${detail}`,
			);
		}
		if (e.event.endsWith("_unparsed")) {
			anomalies.push(
				`- ${e.task !== undefined ? `Task ${e.task}: ` : ""}${e.event}（unparsed，需检查输出格式漂移）`,
			);
		}
	}
	const ungrouped = events.filter((event) => event.task === undefined);
	const performance = summarizeTaskPerformance(events);
	if (performance.reviewer.incomplete > 0) {
		anomalies.push(
			`- Whole-task reviewer: ${performance.reviewer.incomplete} 次结果缺失（断档）`,
		);
	}
	if (performance.verification.incomplete > 0) {
		anomalies.push(
			`- Final verification: ${performance.verification.incomplete} 次结果缺失（断档）`,
		);
	}
	return anomalies;
}

function minutesBetween(a: string, b: string): number {
	return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
}

function renderTaskGroup(g: TaskGroup, item?: TraceTaskItem): string {
	const first = g.events[0]?.ts;
	const last = g.events[g.events.length - 1]?.ts;
	const rounds =
		g.events.length === 0
			? 0
			: Math.max(
					countBy(g.events, "implement:start"),
					countBy(g.events, "task-reviewer:start"),
					1,
				);
	const lastVerdict = [...g.events]
		.reverse()
		.find((e) => e.event === "task-reviewer:verdict");
	const lastStatus = [...g.events]
		.reverse()
		.find((e) => e.event === "implement:status");
	const parts = [
		`Task ${g.task}: ${rounds} 轮`,
		item ? `task.json=${item.status}` : null,
		lastStatus ? `status=${lastStatus.detail}` : null,
		!lastStatus && item?.result ? `result=${item.result}` : null,
		lastVerdict ? lastVerdict.detail : null,
		first && last ? `${minutesBetween(first, last)}min` : null,
	].filter(Boolean);
	return `  ${parts.join(" | ")}`;
}

export function buildPathSummary(
	events: TraceEvent[],
	boundaries?: PhaseBoundaries,
	taskItems: TraceTaskItem[] = [],
): string {
	const { groups: eventGroups, ungrouped } = groupByTask(events);
	const groupMap = new Map(eventGroups.map((group) => [group.task, group]));
	for (const item of taskItems) {
		if (!groupMap.has(item.id)) {
			groupMap.set(item.id, { task: item.id, events: [] });
		}
	}
	const groups = [...groupMap.values()].sort((a, b) => a.task - b.task);
	const itemMap = new Map(taskItems.map((item) => [item.id, item]));
	const lines: string[] = [];

	lines.push("Phase 边界:");
	lines.push(
		`  PRD 固化: ${boundaries?.prdCreatedAt ?? "边界未知"}`,
		`  plan 结束: ${boundaries?.planEnd ?? "边界未知"}`,
	);

	if (groups.length > 0) {
		lines.push("", "任务:");
		for (const g of groups) lines.push(renderTaskGroup(g, itemMap.get(g.task)));
	}

	const transitions = events.filter((e) => e.event === "task:transition");
	if (transitions.length > 0) {
		lines.push("", `状态转换 (${transitions.length}):`);
		for (const e of transitions) lines.push(`  ${e.ts} ${e.detail}`);
	}

	const interventions = events.filter(
		(e) => e.event === "user:prompt" && !parseTaskNotification(e.detail),
	);
	if (interventions.length > 0) {
		lines.push("", `用户干预 (${interventions.length}):`);
		for (const e of interventions) lines.push(`  ${e.ts} ${e.detail}`);
	}

	const notifications = events.filter(
		(e) =>
			e.event === "agent:notification" ||
			(e.event === "user:prompt" && Boolean(parseTaskNotification(e.detail))),
	);
	if (notifications.length > 0) {
		const failures = notifications.filter((event) => {
			const parsed =
				event.event === "agent:notification"
					? { status: event.status }
					: parseTaskNotification(event.detail);
			return parsed?.status?.toLowerCase() === "failed";
		}).length;
		lines.push("", `Agent 通知: ${notifications.length} 条 | ${failures} 失败`);
	}

	const performance = summarizeTaskPerformance(events);
	if (
		performance.reviewer.attempts > 0 ||
		performance.verification.attempts > 0 ||
		performance.parallelism
	) {
		lines.push("", "性能阶段:");
		if (performance.reviewer.attempts > 0) {
			lines.push(
				`  task-reviewer: ${performance.reviewer.active_minutes}min | ${performance.reviewer.attempts} 次 | ${performance.reviewer.failures} 失败 | ${performance.reviewer.errors} 错误`,
			);
		}
		if (performance.verification.attempts > 0) {
			lines.push(
				`  final verification: ${performance.verification.active_minutes}min | ${performance.verification.attempts} 次 | ${performance.verification.failures} 失败 | ${performance.verification.errors} 错误`,
			);
		}
		if (performance.parallelism) {
			const gates = Object.entries(performance.parallelism.final_gates)
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([repository, count]) => `${repository}=${count}`)
				.join(", ");
			lines.push(
				`  parallelism: wall ${performance.parallelism.wall_minutes}min | agent ${performance.parallelism.agent_minutes}min | waves ${performance.parallelism.waves} | shards ${performance.parallelism.review_shards} | retries ${performance.parallelism.shard_retries} | fix groups ${performance.parallelism.fix_groups} | fix retries ${performance.parallelism.fix_retries} | final gates ${gates || "0"}`,
			);
		}
	}

	const reviewSummary = buildReviewTraceSummary(events);
	if (reviewSummary.length > 0) {
		lines.push("", "对抗审查:", ...reviewSummary);
	}

	const otherEvents = ungrouped.filter(
		(e) =>
			e.event !== "task:transition" &&
			e.event !== "user:prompt" &&
			e.event !== "agent:notification" &&
			e.event !== "task-reviewer:start" &&
			e.event !== "task-reviewer:verdict" &&
			e.event !== "verification:start" &&
			e.event !== "verification:result" &&
			!e.event.startsWith("review:"),
	);
	if (otherEvents.length > 0) {
		lines.push("", `其他事件: ${otherEvents.length}`);
	}

	const anomalies = collectAnomalies(events);
	lines.push(
		"",
		anomalies.length > 0 ? `异常:\n${anomalies.join("\n")}` : "无异常。",
	);
	return lines.join("\n");
}

/** 查文件首次提交时间（--diff-filter=A 最早一条）；git 不可用或未提交返回 null。 */
function gitFirstCommitISO(taskDir: string, file: string): string | null {
	try {
		const out = execSync(
			`git log --diff-filter=A --follow --format=%aI -- "${join(taskDir, file)}"`,
			{ cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"] },
		)
			.toString()
			.trim();
		const lines = out.split("\n").filter(Boolean);
		return lines.length > 0 ? lines[lines.length - 1] : null;
	} catch {
		return null;
	}
}

function resolveBoundaries(taskDir: string): PhaseBoundaries {
	return {
		prdCreatedAt: gitFirstCommitISO(taskDir, "prd.md"),
		planEnd: gitFirstCommitISO(taskDir, "plan.md"),
	};
}

function readTaskItems(taskDir: string): TraceTaskItem[] {
	try {
		const task = JSON.parse(
			readFileSync(join(taskDir, "task.json"), "utf-8"),
		) as { tasks?: Array<Record<string, unknown>> };
		return (task.tasks ?? []).flatMap((item) =>
			typeof item.id === "number" && typeof item.status === "string"
				? [
						{
							id: item.id,
							status: item.status,
							result: typeof item.result === "string" ? item.result : undefined,
						},
					]
				: [],
		);
	} catch {
		return [];
	}
}

function reconcileCurrentReviewStates(
	taskDir: string,
	events: TraceEvent[],
): TraceEvent[] {
	const reconciled = [...events];
	for (const target of ["prd", "plan"] as const) {
		const state = readCurrentReviewState(taskDir, target);
		if (!state) continue;
		reconciled.push({
			ts: events.at(-1)?.ts ?? "",
			phase: "review",
			event: "review:state",
			detail: state.current
				? `current ledger status: ${state.status}`
				: "reviewed document content changed",
			target,
			round: state.rounds,
			status: state.status,
		});
	}
	return reconciled;
}

type ParsedTaskNotification = NonNullable<
	ReturnType<typeof parseTaskNotification>
>;

function notificationFromTraceEvent(
	event: TraceEvent,
): ParsedTaskNotification | null {
	const parsed = parseTaskNotification(event.detail);
	if (!event.taskId) return parsed;
	return {
		taskId: event.taskId,
		status: event.status ?? parsed?.status,
		detail: parsed?.detail ?? event.detail,
		reason: event.reason ?? parsed?.reason,
	};
}

function projectTracePaths(taskDir: string): string[] {
	const shDir = join(taskDir, "..", "..");
	const paths: string[] = [];
	const archiveDir = join(shDir, "trace.archive");
	if (existsSync(archiveDir)) {
		for (const file of readdirSync(archiveDir).sort()) {
			if (file.endsWith(".jsonl")) paths.push(join(archiveDir, file));
		}
	}
	const activeTrace = join(shDir, "trace.jsonl");
	if (existsSync(activeTrace)) paths.push(activeTrace);
	return paths;
}

function readProjectNotifications(
	taskDir: string,
): Map<string, ParsedTaskNotification> {
	const notifications = new Map<string, ParsedTaskNotification>();
	for (const path of projectTracePaths(taskDir)) {
		let events: TraceEvent[];
		try {
			events = readTraceEvents(path);
		} catch {
			continue;
		}
		for (const event of events) {
			if (
				event.event !== "user:prompt" &&
				event.event !== "agent:notification"
			) {
				continue;
			}
			const notification = notificationFromTraceEvent(event);
			if (notification?.taskId) {
				notifications.set(notification.taskId, notification);
			}
		}
	}
	return notifications;
}

function enrichTaskNotifications(
	taskDir: string,
	events: TraceEvent[],
): TraceEvent[] {
	const projectNotifications = readProjectNotifications(taskDir);
	return events.map((event) => {
		if (event.event !== "user:prompt" && event.event !== "agent:notification") {
			return event;
		}
		const parsed = notificationFromTraceEvent(event);
		if (!parsed) return event;
		const notification =
			(parsed.taskId && projectNotifications.get(parsed.taskId)) || parsed;
		return {
			...event,
			event: "agent:notification",
			detail: notification.detail,
			status: notification.status,
			reason: notification.reason,
			taskId: notification.taskId,
		};
	});
}

/** 使用当前 ledger hash 校正历史 trace 中的审查状态。 */
export function buildTaskPathSummary(
	taskDir: string,
	events: TraceEvent[],
): string {
	const enriched = enrichTaskNotifications(taskDir, events);
	return buildPathSummary(
		reconcileCurrentReviewStates(taskDir, enriched),
		resolveBoundaries(taskDir),
		readTaskItems(taskDir),
	);
}

function formatEvent(event: TraceEvent): string {
	const time = event.ts.replace("T", " ").replace("Z", "");
	const phase = pc.cyan(event.phase.padEnd(12));
	const eventName = pc.yellow(event.event.padEnd(25));
	return `${pc.dim(time)} ${phase} ${eventName} ${event.detail}`;
}

export const traceCommand = new Command("trace")
	.description("查看任务执行路径摘要")
	.option("--task <dir>", "指定任务目录")
	.option("--diff <tasks...>", "对比两个任务的路径差异")
	.option("--raw", "显示原始事件列表")
	.action((options: { task?: string; diff?: string[]; raw?: boolean }) => {
		if (options.diff && options.diff.length >= 2) {
			// diff 模式
			const dir1 = findTaskDir(options.diff[0]);
			const dir2 = findTaskDir(options.diff[1]);
			if (!dir1 || !dir2) {
				logError("无法找到指定的任务目录");
				process.exit(1);
			}
			const events1 = readTraceEvents(join(dir1, "trace.jsonl"));
			const events2 = readTraceEvents(join(dir2, "trace.jsonl"));
			console.log(`\n${pc.bold("任务 1:")} ${options.diff[0]}`);
			console.log(buildTaskPathSummary(dir1, events1));
			console.log(`\n${pc.bold("任务 2:")} ${options.diff[1]}`);
			console.log(buildTaskPathSummary(dir2, events2));
			return;
		}

		const taskDir = findTaskDir(options.task);
		if (!taskDir) {
			logWarn("未找到包含 trace.jsonl 的任务目录");
			log("使用 --task <dir> 指定任务目录");
			return;
		}

		const events = readTraceEvents(join(taskDir, "trace.jsonl"));
		if (events.length === 0) {
			logWarn("trace.jsonl 为空");
			return;
		}

		const taskName = taskDir.split("/").pop() || taskDir;
		console.log(`\n${pc.bold(`执行路径 - ${taskName}`)}\n`);

		if (options.raw) {
			for (const event of events) {
				console.log(formatEvent(event));
			}
		} else {
			console.log(buildTaskPathSummary(taskDir, events));
		}
		console.log("");
	});
