export interface PerformanceTraceEvent {
	ts: string;
	event: string;
	task?: number;
	round?: number;
	status?: string;
	detail?: string;
	durationMs?: number;
	shard_id?: string;
	fix_group?: string;
	repository?: string;
}

export interface StagePerformance {
	attempts: number;
	completed: number;
	failures: number;
	errors: number;
	active_minutes: number;
	incomplete: number;
}

export interface TaskPerformance {
	reviewer: StagePerformance;
	verification: StagePerformance;
	parallelism?: ParallelismPerformance;
}

export interface ParallelismPerformance {
	wall_minutes: number;
	agent_minutes: number;
	waves: number;
	review_shards: number;
	shard_retries: number;
	fix_groups: number;
	fix_retries: number;
	final_gates: Record<string, number>;
}

interface StageDefinition {
	start: string;
	end: string;
}

function emptyStage(): StagePerformance {
	return {
		attempts: 0,
		completed: 0,
		failures: 0,
		errors: 0,
		active_minutes: 0,
		incomplete: 0,
	};
}

function summarizeStage(
	events: PerformanceTraceEvent[],
	definition: StageDefinition,
): StagePerformance {
	const summary = emptyStage();
	const starts = new Map<number, number>();
	let fallbackRound = 0;
	let activeMs = 0;
	for (const event of [...events].sort(
		(a, b) => Date.parse(a.ts) - Date.parse(b.ts),
	)) {
		if (event.event === definition.start) {
			const round = event.round ?? ++fallbackRound;
			fallbackRound = Math.max(fallbackRound, round);
			const startedAt = Date.parse(event.ts);
			if (!Number.isNaN(startedAt) && !starts.has(round)) {
				starts.set(round, startedAt);
				summary.attempts++;
			}
			continue;
		}
		if (event.event !== definition.end) continue;
		const round = event.round ?? [...starts.keys()].at(-1);
		if (round === undefined) continue;
		const startedAt = starts.get(round);
		const endedAt = Date.parse(event.ts);
		if (startedAt === undefined || Number.isNaN(endedAt)) continue;
		activeMs +=
			typeof event.durationMs === "number"
				? Math.max(0, event.durationMs)
				: Math.max(0, endedAt - startedAt);
		starts.delete(round);
		summary.completed++;
		const status = event.status?.toUpperCase();
		if (status === "ERROR") {
			summary.errors++;
		} else if (
			(status !== undefined && status !== "PASS") ||
			(status === undefined && event.detail?.includes("FAIL"))
		) {
			summary.failures++;
		}
	}
	summary.active_minutes = Math.round(activeMs / 60000);
	summary.incomplete = starts.size;
	return summary;
}

function roundedMinutes(milliseconds: number): number {
	return Math.round(milliseconds / 60000);
}

/** 相互重叠的 item 区间合并为一个 wave；wave 数即 dispatch 波次。区间半开：首尾相接（start === lastEnd）算串行两波。 */
function countWaves(intervals: Array<[number, number]>): number {
	const sorted = [...intervals].sort(([a], [b]) => a - b);
	let waves = 0;
	let lastEnd = Number.NEGATIVE_INFINITY;
	for (const [start, end] of sorted) {
		if (start >= lastEnd) waves++;
		lastEnd = Math.max(lastEnd, end);
	}
	return waves;
}

function summarizeParallelism(
	events: PerformanceTraceEvent[],
): ParallelismPerformance | undefined {
	// item start/complete 是 controller 记录的逻辑 dispatch 区间，精度低于 agent 实际运行区间。
	const itemStarts = new Map<number, number>();
	const itemIntervals: Array<[number, number]> = [];
	const shardStarts = new Map<string, number>();
	const shardRounds = new Map<string, number>();
	const shardIntervals: Array<[number, number]> = [];
	const fixStarts = new Map<string, number>();
	const fixRounds = new Map<string, number>();
	const fixIntervals: Array<[number, number]> = [];
	const finalGates: Record<string, number> = {};
	for (const event of [...events].sort(
		(a, b) => Date.parse(a.ts) - Date.parse(b.ts),
	)) {
		const timestamp = Date.parse(event.ts);
		if (Number.isNaN(timestamp)) continue;
		if (event.event === "implement:start" && event.task !== undefined) {
			if (!itemStarts.has(event.task)) itemStarts.set(event.task, timestamp);
			continue;
		}
		if (event.event === "implement:status" && event.task !== undefined) {
			const startedAt = itemStarts.get(event.task);
			if (startedAt !== undefined) {
				itemIntervals.push([startedAt, timestamp]);
				itemStarts.delete(event.task);
			}
			continue;
		}
		if (event.event === "task-reviewer:start" && event.shard_id) {
			const key = `${event.shard_id}:${event.round ?? 1}`;
			shardStarts.set(key, timestamp);
			shardRounds.set(
				event.shard_id,
				(shardRounds.get(event.shard_id) ?? 0) + 1,
			);
			continue;
		}
		if (event.event === "task-reviewer:verdict" && event.shard_id) {
			const key = `${event.shard_id}:${event.round ?? 1}`;
			const startedAt = shardStarts.get(key);
			if (startedAt !== undefined) {
				shardIntervals.push([startedAt, timestamp]);
				shardStarts.delete(key);
			}
			continue;
		}
		if (event.event === "fix-group:start" && event.fix_group) {
			const key = `${event.fix_group}:${event.round ?? 1}`;
			fixStarts.set(key, timestamp);
			fixRounds.set(event.fix_group, (fixRounds.get(event.fix_group) ?? 0) + 1);
			continue;
		}
		if (event.event === "fix-group:result" && event.fix_group) {
			const key = `${event.fix_group}:${event.round ?? 1}`;
			const startedAt = fixStarts.get(key);
			if (startedAt !== undefined) {
				fixIntervals.push([startedAt, timestamp]);
				fixStarts.delete(key);
			}
			continue;
		}
		if (event.event === "verification:result" && event.repository) {
			finalGates[event.repository] = (finalGates[event.repository] ?? 0) + 1;
		}
	}
	if (
		itemIntervals.length === 0 &&
		shardRounds.size === 0 &&
		fixRounds.size === 0 &&
		!Object.keys(finalGates).length
	) {
		return undefined;
	}
	const sorted = [...itemIntervals, ...shardIntervals, ...fixIntervals].sort(
		([a], [b]) => a - b,
	);
	let wallMs = 0;
	let lastEnd = Number.NEGATIVE_INFINITY;
	for (const [start, end] of sorted) {
		if (end <= lastEnd) continue;
		wallMs += end - Math.max(start, lastEnd);
		lastEnd = end;
	}
	const agentMs = sorted.reduce(
		(total, [start, end]) => total + end - start,
		0,
	);
	return {
		wall_minutes: roundedMinutes(wallMs),
		agent_minutes: roundedMinutes(agentMs),
		waves: countWaves(itemIntervals),
		review_shards: shardRounds.size,
		shard_retries: [...shardRounds.values()].reduce(
			(total, attempts) => total + Math.max(0, attempts - 1),
			0,
		),
		fix_groups: fixRounds.size,
		fix_retries: [...fixRounds.values()].reduce(
			(total, attempts) => total + Math.max(0, attempts - 1),
			0,
		),
		final_gates: finalGates,
	};
}

/** 汇总 task-reviewer 与 final verification 的独立尝试次数和实际耗时。 */
export function summarizeTaskPerformance(
	events: PerformanceTraceEvent[],
): TaskPerformance {
	const ungrouped = events.filter((event) => event.task === undefined);
	const parallelism = summarizeParallelism(events);
	return {
		reviewer: summarizeStage(
			ungrouped.filter((event) => !event.shard_id),
			{
				start: "task-reviewer:start",
				end: "task-reviewer:verdict",
			},
		),
		verification: summarizeStage(
			ungrouped.filter((event) => !event.repository),
			{
				start: "verification:start",
				end: "verification:result",
			},
		),
		...(parallelism ? { parallelism } : {}),
	};
}
