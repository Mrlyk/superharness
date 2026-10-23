#!/usr/bin/env node
// collect-metrics.mjs — deterministic to-coder-metrics/1 JSON for a task directory.
// Node builtins + git subprocess only. No npm dependencies.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectReportMetrics } from "./report-metrics.mjs";

const GAP_THRESHOLD_MS = 30 * 60 * 1000;
const DISPATCH_SPAN_CAP_MS = 3 * 60 * 60 * 1000;
const DISPATCH_EVENTS = new Set(["implement:start", "task-reviewer:start"]);

class MetricsError extends Error {}

function parseArgs(argv) {
	const args = argv.slice(2);
	let taskDir = null;
	let repo = null;
	for (let i = 0; i < args.length; i++) {
		if (args[i] === "--repo") {
			repo = args[i + 1];
			i++;
		} else if (taskDir === null) {
			taskDir = args[i];
		}
	}
	return { taskDir, repo };
}

function git(repo, args) {
	try {
		return execFileSync("git", ["-C", repo, ...args], {
			encoding: "utf-8",
		});
	} catch (err) {
		throw new MetricsError(
			`git 命令执行失败：git ${args.join(" ")}（${err.message}）`,
		);
	}
}

function tryGit(repo, args) {
	try {
		return git(repo, args);
	} catch {
		return null;
	}
}

function loadTaskEvidence(taskDir) {
	if (!existsSync(taskDir)) {
		throw new MetricsError(`task 目录不存在：${taskDir}`);
	}
	const taskJsonPath = join(taskDir, "task.json");
	if (!existsSync(taskJsonPath)) {
		throw new MetricsError(`task.json 不存在：${taskJsonPath}`);
	}
	let task;
	try {
		task = JSON.parse(readFileSync(taskJsonPath, "utf-8"));
	} catch (err) {
		throw new MetricsError(`task.json 解析失败：${err.message}`);
	}

	const warnings = [];
	const traceEvents = [];
	const tracePath = join(taskDir, "trace.jsonl");
	if (existsSync(tracePath)) {
		const raw = readFileSync(tracePath, "utf-8");
		const lines = raw.split("\n");
		let hadBadLine = false;
		for (const line of lines) {
			if (!line.trim()) continue;
			try {
				const parsed = JSON.parse(line);
				if (
					parsed &&
					typeof parsed.ts === "string" &&
					typeof parsed.event === "string"
				) {
					traceEvents.push(parsed);
				}
			} catch {
				hadBadLine = true;
			}
		}
		if (hadBadLine) {
			warnings.push("trace.jsonl 存在无法解析的行，已跳过");
		}
	} else {
		warnings.push("trace.jsonl 缺失，时间线仅含 commit 与 task.json 时间戳");
	}

	let verificationText = null;
	const verificationPath = join(taskDir, "verification.md");
	if (existsSync(verificationPath)) {
		verificationText = readFileSync(verificationPath, "utf-8");
	}

	return { task, traceEvents, verificationText, warnings };
}

function resolveRepo(taskDir, repoArg) {
	if (repoArg) return repoArg;
	try {
		return execFileSync(
			"git",
			["-C", taskDir, "rev-parse", "--show-toplevel"],
			{ encoding: "utf-8" },
		).trim();
	} catch (err) {
		throw new MetricsError(`无法定位 git 仓库根目录：${err.message}`);
	}
}

function resolveHead(evidence, repo) {
	if (evidence.verificationText) {
		const match = evidence.verificationText.match(
			/Verified Implementation HEAD[:：]\s*([0-9a-f]{7,40})/,
		);
		if (match) {
			const full = tryGit(repo, ["rev-parse", match[1]]);
			return { sha: full ? full.trim() : match[1], source: "verification" };
		}
	}
	const items = evidence.task.tasks ?? [];
	for (let i = items.length - 1; i >= 0; i--) {
		// head 语义是主仓库修订：跨仓库 item（repo 字段）的 SHA 不在主仓库，跳过。
		if (items[i].commit && !items[i].repo) {
			return { sha: items[i].commit, source: "last-task-commit" };
		}
	}
	const sha = git(repo, ["rev-parse", "HEAD"]).trim();
	return { sha, source: "repo-head" };
}

function epochOf(ts) {
	const ms = Date.parse(ts);
	return Number.isNaN(ms) ? null : ms;
}

function commitLog(repo, base, head) {
	if (!base) return [];
	const out = git(repo, [
		"log",
		`${base}..${head}`,
		"--format=%H %cI %P",
	]).trim();
	if (!out) return [];
	return out
		.split("\n")
		.map((line) => {
			const [sha, ts, ...parents] = line.split(" ");
			const epoch = epochOf(ts);
			return epoch === null
				? null
				: { sha, ts, epoch, parentCount: parents.length };
		})
		.filter((entry) => entry !== null);
}

function numstat(repo, args) {
	const out = git(repo, [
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

function buildTimeline(evidence, commits) {
	const events = [];
	// Priority within identical ts (stable sort keeps push order): meta < commit < trace.
	// This lets real trace events (dispatch/transition) win as the "left" bearer for
	// the next gap when a meta/commit timestamp coincides with a trace event.
	for (const key of ["created_at", "updated_at", "completed_at"]) {
		const ts = evidence.task[key];
		if (typeof ts !== "string") continue;
		const epoch = epochOf(ts);
		if (epoch !== null) events.push({ epoch, ts, type: "meta", key });
	}
	for (const c of commits) {
		events.push({ epoch: c.epoch, ts: c.ts, type: "commit", sha: c.sha });
	}
	for (const e of evidence.traceEvents) {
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

function activeMs(segment) {
	let total = 0;
	const warnings = [];
	for (let i = 0; i + 1 < segment.length; i++) {
		const left = segment[i];
		const right = segment[i + 1];
		const gap = right.epoch - left.epoch;
		if (gap <= 0) continue;
		if (left.type === "dispatch") {
			if (gap > DISPATCH_SPAN_CAP_MS) {
				total += DISPATCH_SPAN_CAP_MS;
				warnings.push(
					`${left.event ?? "派发事件"} 起的派发区间超过 3 小时上限，按 180 分钟计入`,
				);
			} else {
				total += gap;
			}
		} else if (gap <= GAP_THRESHOLD_MS) {
			total += gap;
		}
	}
	return { ms: total, warnings };
}

function toMinutes(ms) {
	return Math.round(ms / 60000);
}

function phaseMinutes(timeline) {
	const buckets = { plan: 0, implement: 0, check: 0, qa: 0 };
	if (timeline.length === 0) return buckets;

	const workflowStart = timeline.find(
		(e) =>
			e.type !== "meta" && e.type !== "commit" && e.event === "workflow:start",
	);
	let currentPhase = workflowStart
		? workflowStart.phase
		: (timeline[0].phase ?? null);

	let segmentStart = 0;
	for (let i = 0; i < timeline.length; i++) {
		const e = timeline[i];
		if (e.type === "normal" && e.event === "task:transition") {
			const segment = timeline.slice(segmentStart, i + 1);
			const { ms } = activeMs(segment);
			if (currentPhase && buckets[currentPhase] !== undefined) {
				buckets[currentPhase] += ms;
			}
			currentPhase = e.to;
			segmentStart = i;
		}
	}
	const finalSegment = timeline.slice(segmentStart);
	const { ms } = activeMs(finalSegment);
	if (currentPhase && buckets[currentPhase] !== undefined) {
		buckets[currentPhase] += ms;
	}
	return buckets;
}

function countPhaseEvents(traceEvents) {
	const workflowStart = traceEvents.find((e) => e.event === "workflow:start");
	let currentPhase = workflowStart
		? workflowStart.phase
		: (traceEvents[0]?.phase ?? null);

	let clarifications = 0;
	let userRequested = 0;
	let reviewLoops = 0;
	let qaLoops = 0;

	for (const e of traceEvents) {
		if (
			e.event === "user:prompt" &&
			!/^<task-notification>/i.test(e.detail?.trim() ?? "")
		) {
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

	return {
		clarifications,
		rework: {
			total: userRequested + reviewLoops + qaLoops,
			user_requested: userRequested,
			review_loops: reviewLoops,
			qa_loops: qaLoops,
		},
	};
}

function summarizeStagePerformance(traceEvents, definition) {
	const summary = {
		attempts: 0,
		completed: 0,
		failures: 0,
		errors: 0,
		active_minutes: 0,
		incomplete: 0,
	};
	const starts = new Map();
	let fallbackRound = 0;
	let activeMs = 0;
	for (const event of [...traceEvents].sort(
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
	summary.active_minutes = toMinutes(activeMs);
	summary.incomplete = starts.size;
	return summary;
}

function summarizeTaskPerformance(traceEvents) {
	const ungrouped = traceEvents.filter((event) => event.task === undefined);
	const parallelism = summarizeParallelism(traceEvents);
	return {
		reviewer: summarizeStagePerformance(
			ungrouped.filter((event) => !event.shard_id),
			{
				start: "task-reviewer:start",
				end: "task-reviewer:verdict",
			},
		),
		verification: summarizeStagePerformance(
			ungrouped.filter((event) => !event.repository),
			{
				start: "verification:start",
				end: "verification:result",
			},
		),
		...(parallelism ? { parallelism } : {}),
	};
}

function summarizeParallelism(events) {
	// item start/complete 是 controller 记录的逻辑 dispatch 区间，精度低于 agent 实际运行区间。
	const itemStarts = new Map();
	const itemIntervals = [];
	const shardStarts = new Map();
	const shardRounds = new Map();
	const shardIntervals = [];
	const fixStarts = new Map();
	const fixRounds = new Map();
	const fixIntervals = [];
	const finalGates = {};
	for (const event of [...events].sort(
		(a, b) => Date.parse(a.ts) - Date.parse(b.ts),
	)) {
		const timestamp = Date.parse(event.ts);
		if (Number.isNaN(timestamp)) continue;
		if (event.event === "implement:start" && event.task !== undefined) {
			if (!itemStarts.has(event.task)) itemStarts.set(event.task, timestamp);
		} else if (event.event === "implement:status" && event.task !== undefined) {
			const startedAt = itemStarts.get(event.task);
			if (startedAt !== undefined) {
				itemIntervals.push([startedAt, timestamp]);
				itemStarts.delete(event.task);
			}
		} else if (event.event === "task-reviewer:start" && event.shard_id) {
			const key = `${event.shard_id}:${event.round ?? 1}`;
			shardStarts.set(key, timestamp);
			shardRounds.set(
				event.shard_id,
				(shardRounds.get(event.shard_id) ?? 0) + 1,
			);
		} else if (event.event === "task-reviewer:verdict" && event.shard_id) {
			const key = `${event.shard_id}:${event.round ?? 1}`;
			const startedAt = shardStarts.get(key);
			if (startedAt !== undefined) {
				shardIntervals.push([startedAt, timestamp]);
				shardStarts.delete(key);
			}
		} else if (event.event === "fix-group:start" && event.fix_group) {
			const key = `${event.fix_group}:${event.round ?? 1}`;
			fixStarts.set(key, timestamp);
			fixRounds.set(event.fix_group, (fixRounds.get(event.fix_group) ?? 0) + 1);
		} else if (event.event === "fix-group:result" && event.fix_group) {
			const key = `${event.fix_group}:${event.round ?? 1}`;
			const startedAt = fixStarts.get(key);
			if (startedAt !== undefined) {
				fixIntervals.push([startedAt, timestamp]);
				fixStarts.delete(key);
			}
		} else if (event.event === "verification:result" && event.repository) {
			finalGates[event.repository] = (finalGates[event.repository] ?? 0) + 1;
		}
	}
	if (
		itemIntervals.length === 0 &&
		shardRounds.size === 0 &&
		fixRounds.size === 0 &&
		Object.keys(finalGates).length === 0
	)
		return undefined;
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
		wall_minutes: toMinutes(wallMs),
		agent_minutes: toMinutes(agentMs),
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

/** 相互重叠的 item 区间合并为一个 wave；wave 数即 dispatch 波次。区间半开：首尾相接（start === lastEnd）算串行两波。 */
function countWaves(intervals) {
	const sorted = [...intervals].sort(([a], [b]) => a - b);
	let waves = 0;
	let lastEnd = Number.NEGATIVE_INFINITY;
	for (const [start, end] of sorted) {
		if (start >= lastEnd) waves++;
		lastEnd = Math.max(lastEnd, end);
	}
	return waves;
}

function resolveT0(timeline, ctx) {
	const { repo, base, warnings } = ctx;
	const transition = timeline.find(
		(e) =>
			e.type === "normal" &&
			e.event === "task:transition" &&
			e.from === "plan" &&
			e.to === "implement",
	);
	if (transition) return transition;

	const implementStart = timeline.find(
		(e) => e.type === "dispatch" && e.event === "implement:start",
	);
	if (implementStart) return implementStart;

	if (base) {
		const out = tryGit(repo, ["log", "-1", "--format=%cI", base]);
		if (out) {
			const epoch = epochOf(out.trim());
			if (epoch !== null) {
				warnings.push(
					"implement 起点缺 trace 事件，task 1 时长以 base 提交时间为起点",
				);
				return { epoch, ts: out.trim(), type: "normal" };
			}
		}
	}
	return null;
}

function itemMetrics(items, timeline, ctx) {
	const { repo, warnings } = ctx;
	let prevBoundary = resolveT0(timeline, ctx);
	const results = [];

	for (const item of items) {
		if (!item.commit) {
			results.push({
				id: item.id,
				name: item.name,
				status: item.status,
				commit: null,
				active_minutes: null,
				insertions: null,
				deletions: null,
				files_changed: null,
				duration_source: "unavailable",
			});
			continue;
		}

		const commitEvent = timeline.find(
			(e) => e.type === "commit" && e.sha === item.commit,
		);
		let numstatResult;
		const itemRepo = taskRepository(repo, item.repo);
		try {
			numstatResult = numstatAtCommit(itemRepo, item.commit);
		} catch {
			warnings.push(
				`任务项 ${item.id} 的仓库行数统计失败（${itemRepo}），按不可用处理`,
			);
			numstatResult = { insertions: null, deletions: null, files: null };
		}

		let activeMinutesValue = null;
		let durationSource = "unavailable";
		if (prevBoundary && commitEvent) {
			const segment = [
				prevBoundary,
				...timeline.filter(
					(e) => e.epoch > prevBoundary.epoch && e.epoch <= commitEvent.epoch,
				),
			];
			const { ms, warnings: segWarnings } = activeMs(segment);
			activeMinutesValue = toMinutes(ms);
			warnings.push(...segWarnings);
			prevBoundary = commitEvent;
			durationSource = "commit-boundary";
		}

		results.push({
			id: item.id,
			name: item.name,
			status: item.status,
			commit: item.commit,
			active_minutes: activeMinutesValue,
			insertions: numstatResult.insertions,
			deletions: numstatResult.deletions,
			files_changed: numstatResult.files,
			duration_source: durationSource,
		});
	}

	return results;
}

function numstatAtCommit(repo, commit) {
	return numstat(repo, ["show", "--numstat", "--format=", commit]);
}

function taskRepository(primaryRepo, itemRepo) {
	return itemRepo ? resolve(primaryRepo, itemRepo) : resolve(primaryRepo);
}

function isCrossRepository(primaryRepo, itemRepo) {
	return (
		Boolean(itemRepo) &&
		taskRepository(primaryRepo, itemRepo) !== resolve(primaryRepo)
	);
}

// 跨仓库 task item（item.repo 指向 sibling 仓库）：取各自仓库的 commit 时间注入时间线，
// 让 commit-boundary 时长切分对跨仓库提交同样成立；取不到时留 warning 并跳过。
function crossRepoCommitLog(items, repo, warnings) {
	const entries = [];
	for (const item of items) {
		if (!isCrossRepository(repo, item.repo) || !item.commit) continue;
		const itemRepo = taskRepository(repo, item.repo);
		const out = tryGit(itemRepo, ["log", "-1", "--format=%H %cI", item.commit]);
		if (!out) {
			warnings.push(
				`任务项 ${item.id} 的跨仓库提交 ${item.commit.slice(0, 7)} 无法在 ${itemRepo} 解析，时长与行数按不可用处理`,
			);
			continue;
		}
		const [sha, ts] = out.trim().split(" ");
		const epoch = epochOf(ts);
		if (epoch !== null) entries.push({ sha, ts, epoch, parentCount: 1 });
	}
	return entries;
}

function main() {
	if (process.argv.includes("--runtime")) {
		process.stdout.write(
			`${JSON.stringify(collectReportMetrics(process.argv.slice(2)), null, "\t")}\n`,
		);
		return;
	}
	const { taskDir, repo: repoArg } = parseArgs(process.argv);
	if (!taskDir) {
		throw new MetricsError("缺少必需参数 <task-dir>");
	}

	const evidence = loadTaskEvidence(taskDir);
	if (evidence.task.schema_version === 3) {
		process.stdout.write(
			`${JSON.stringify(collectReportMetrics(process.argv.slice(2)), null, "\t")}\n`,
		);
		return;
	}
	const repo = resolveRepo(taskDir, repoArg);
	const warnings = [...evidence.warnings];

	const base = evidence.task.implementation?.base_sha ?? null;
	if (!base) {
		warnings.push("implementation.base_sha 缺失，代码量与 commit 数不可用");
	}

	const { sha: head, source: headSource } = resolveHead(evidence, repo);
	const itemsForCross = evidence.task.tasks ?? [];
	const crossCommits = crossRepoCommitLog(itemsForCross, repo, warnings);
	const commits = [
		...(base ? commitLog(repo, base, head) : []),
		...crossCommits,
	];
	const timeline = buildTimeline(evidence, commits);

	const totalActive = activeMs(timeline);
	warnings.push(...totalActive.warnings);

	const buckets = phaseMinutes(timeline);
	const counts = countPhaseEvents(evidence.traceEvents);
	const performance = summarizeTaskPerformance(evidence.traceEvents);

	const items = evidence.task.tasks ?? [];
	const itemCtx = { repo, base, warnings };
	const items_metrics = itemMetrics(items, timeline, itemCtx);

	const itemShas = new Set(items.map((i) => i.commit).filter(Boolean));
	const unaccounted = commits.filter(
		(c) => c.parentCount > 1 || !itemShas.has(c.sha),
	);
	if (unaccounted.length > 0) {
		warnings.push(
			`base..head 范围内有 ${unaccounted.length} 个提交未关联到任务项或为合并提交，总量仍按完整范围统计`,
		);
	}

	const totalsNumstat = base
		? numstat(repo, ["diff", "--numstat", `${base}..${head}`])
		: null;
	// 跨仓库 item 的行数并入总量：主仓库 diff 覆盖不到 sibling 仓库的提交。
	if (totalsNumstat) {
		for (const metric of items_metrics) {
			const source = items.find((i) => i.id === metric.id);
			if (!isCrossRepository(repo, source?.repo) || metric.insertions === null)
				continue;
			totalsNumstat.insertions += metric.insertions;
			totalsNumstat.deletions += metric.deletions;
			totalsNumstat.files += metric.files_changed;
		}
	}
	const commitCount = base
		? Number(git(repo, ["rev-list", "--count", `${base}..${head}`]).trim()) +
			crossCommits.length
		: null;

	const result = {
		schema: "to-coder-metrics/1",
		task: {
			id: evidence.task.name ?? null,
			title: evidence.task.title ?? null,
			profile: evidence.task.profile ?? null,
			branch:
				tryGit(repo, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() ?? null,
			base_sha: base,
			head_sha: head,
			head_source: headSource,
			generated_at: new Date().toISOString(),
		},
		totals: {
			active_minutes: toMinutes(totalActive.ms),
			phase_minutes: {
				plan: toMinutes(buckets.plan),
				implement: toMinutes(buckets.implement),
				check: toMinutes(buckets.check),
				qa: toMinutes(buckets.qa),
			},
			insertions: totalsNumstat ? totalsNumstat.insertions : null,
			deletions: totalsNumstat ? totalsNumstat.deletions : null,
			files_changed: totalsNumstat ? totalsNumstat.files : null,
			commits: commitCount,
			task_items: items.length,
			clarifications: counts.clarifications,
			rework: counts.rework,
		},
		performance,
		task_items: items_metrics,
		timeline: {
			events_total: timeline.length,
			first_ts: timeline.length > 0 ? timeline[0].ts : null,
			last_ts: timeline.length > 0 ? timeline[timeline.length - 1].ts : null,
			gap_threshold_minutes: GAP_THRESHOLD_MS / 60000,
		},
		warnings: [...new Set(warnings)],
	};

	process.stdout.write(`${JSON.stringify(result, null, "\t")}\n`);
}

if (
	process.argv[1] &&
	fileURLToPath(import.meta.url) === realpathSync(process.argv[1])
) {
	try {
		main();
	} catch (err) {
		process.stderr.write(
			`${err instanceof MetricsError ? err.message : `未预期错误：${err.message}`}\n`,
		);
		process.exitCode = 1;
	}
}
