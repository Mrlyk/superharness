// 3.x report statistics. Only Node builtins; shipped with every skill installation.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MINUTE = 60000;
const GAP = 30 * MINUTE;

function parseOptions(args) {
	const options = { sessions: [] };
	const values = new Set(["repo", "base", "head", "since", "until", "trace"]);
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		if (arg === "--runtime") continue;
		if (arg === "--worktree") {
			options.worktree = true;
			continue;
		}
		if (!arg.startsWith("--") && !options.taskDir) {
			options.taskDir = arg;
			continue;
		}
		const key = arg.slice(2);
		if (
			(!values.has(key) && key !== "session") ||
			!args[index + 1] ||
			args[index + 1].startsWith("--")
		) {
			throw new Error(`无效参数或缺少参数值：${arg}`);
		}
		const value = args[++index];
		if (key === "session") options.sessions.push(value);
		else options[key] = value;
	}
	if (options.worktree && options.head)
		throw new Error("--worktree 与 --head 不能同时使用");
	if ((options.worktree || options.head) && !options.base)
		throw new Error("指定 --worktree 或 --head 时必须同时指定 --base");
	if (options.since || options.until) {
		const start = Date.parse(options.since);
		const end = Date.parse(options.until);
		if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
			throw new Error(
				"时间范围需要有效的 --since 和 --until，且结束时间不得早于开始时间",
			);
		}
	}
	return options;
}

function git(repo, args) {
	return execFileSync("git", ["-C", repo, ...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
}

function readEvents(path, warnings) {
	if (!existsSync(path)) return [];
	const events = [];
	let invalid = 0;
	for (const line of readFileSync(path, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const event = JSON.parse(line);
			if (
				!event ||
				typeof event.event !== "string" ||
				!Number.isFinite(Date.parse(event.ts))
			)
				throw new Error("invalid event");
			events.push(event);
		} catch {
			invalid++;
		}
	}
	if (invalid)
		warnings.push(`${path} 跳过 ${invalid} 条损坏记录；统计可能不完整`);
	return events;
}

function inWindow(event, options) {
	if (!options.since || !options.until) return false;
	const ts = Date.parse(event.ts);
	return ts >= Date.parse(options.since) && ts <= Date.parse(options.until);
}

function scopedEvents(context, warnings) {
	const { repo, options } = context;
	const sources = [];
	let trace = [];
	if (options.taskDir) {
		const path = join(options.taskDir, "trace.jsonl");
		sources.push(path);
		trace = readEvents(path, warnings).filter(
			(event) =>
				inWindow(event, options) &&
				((!event.session_id && event.event !== "skill:invoke") ||
					options.sessions.length === 0 ||
					options.sessions.includes(event.session_id)),
		);
	}
	if (options.trace) {
		sources.push(resolve(options.trace));
		trace.push(
			...readEvents(options.trace, warnings).filter(
				(event) =>
					inWindow(event, options) &&
					options.sessions.includes(event.session_id),
			),
		);
	}
	return { events: trace, sources };
}

function skillUsage(events, warnings) {
	const unique = new Map();
	for (const event of events) {
		if (event.event !== "skill:invoke") continue;
		const meta = event.detail_meta;
		if (
			typeof meta?.skill_id !== "string" ||
			!meta.skill_id ||
			typeof meta.invocation_id !== "string" ||
			!meta.invocation_id
		) {
			warnings.push("技能调用缺少技能名或调用 ID，未纳入去重统计");
			continue;
		}
		const skill = meta.skill_id.replace(/^\/?superharness[:-]/, "");
		const key = JSON.stringify([
			event.session_id ?? "task-local",
			skill,
			meta.invocation_id,
		]);
		if (!unique.has(key)) unique.set(key, { skill, event });
	}
	const counts = new Map();
	for (const { skill } of unique.values())
		counts.set(skill, (counts.get(skill) ?? 0) + 1);
	const items = [...counts]
		.map(([skill_id, invocations]) => ({ skill_id, invocations }))
		.sort(
			(a, b) =>
				b.invocations - a.invocations || a.skill_id.localeCompare(b.skill_id),
		);
	return {
		total_invocations: unique.size || null,
		distinct_skills: counts.size || null,
		items,
		coverage: unique.size ? "observed-only" : "unavailable",
		note: "仅统计指定范围内已记录的调用；历史未采集或已清理的记录无法补算，调用次数不代表执行成功或耗时。",
	};
}

function duration(events, options) {
	const times = [...new Set(events.map((event) => Date.parse(event.ts)))].sort(
		(a, b) => a - b,
	);
	let active = 0;
	for (let index = 1; index < times.length; index++) {
		const gap = times[index] - times[index - 1];
		if (gap <= GAP) active += gap;
	}
	return {
		elapsed_minutes: options.since
			? Math.round(
					(Date.parse(options.until) - Date.parse(options.since)) / MINUTE,
				)
			: null,
		observed_active_minutes:
			times.length > 1 ? Math.round(active / MINUTE) : null,
		gap_threshold_minutes: GAP / MINUTE,
		note: "时间跨度含等待；记录覆盖的活跃时长仅累加相邻事件间不超过 30 分钟的间隔，不代表完整工时，也不分摊到单个技能。",
	};
}

function rework(events) {
	const records = new Map();
	for (const event of events) {
		if (
			event.event !== "rework:completed" ||
			typeof event.rework_id !== "string" ||
			!event.rework_id.trim() ||
			!["user", "review", "verification"].includes(event.cause) ||
			typeof event.detail !== "string" ||
			!event.detail.trim() ||
			typeof event.evidence !== "string" ||
			!event.evidence.trim()
		)
			continue;
		const key = JSON.stringify([
			event.session_id ?? "task-local",
			event.rework_id,
		]);
		if (!records.has(key))
			records.set(key, {
				id: event.rework_id,
				cause: event.cause,
				detail: event.detail,
				evidence: event.evidence,
			});
	}
	const items = [...records.values()];
	const by_cause = {};
	for (const item of items)
		by_cause[item.cause] = (by_cause[item.cause] ?? 0) + 1;
	return {
		total: items.length || null,
		by_cause,
		items,
		note: "仅计有完成事实和证据引用的返工；用户消息、审查要求修改、计划内 RED 测试失败均不直接计数。没有记录表示缺少证据。",
	};
}

function parseNumstat(output) {
	return output
		.split("\0")
		.filter(Boolean)
		.map((line) => {
			const match = line.match(/^([^\t]+)\t([^\t]+)\t([\s\S]*)$/);
			if (!match) throw new Error("无法解析 Git numstat");
			return {
				path: match[3],
				insertions: match[1] === "-" ? null : Number(match[1]),
				deletions: match[2] === "-" ? null : Number(match[2]),
			};
		});
}

function changeMetrics(context) {
	const { repo, options } = context;
	if (!options.base) return null;
	const base = git(repo, [
		"rev-parse",
		"--verify",
		`${options.base}^{commit}`,
	]).trim();
	const head = git(repo, [
		"rev-parse",
		"--verify",
		`${options.head ?? "HEAD"}^{commit}`,
	]).trim();
	const args = ["diff", "--numstat", "-z", "--no-renames", base];
	if (!options.worktree) args.push(head);
	const files = parseNumstat(
		git(repo, [...args, "--", ".", ":(exclude).superharness"]),
	);
	if (options.worktree) {
		const untracked = git(repo, [
			"ls-files",
			"--others",
			"--exclude-standard",
			"-z",
			"--",
			".",
			":(exclude).superharness",
		]);
		for (const path of untracked.split("\0").filter(Boolean)) {
			const result = spawnSync(
				"git",
				[
					"-C",
					repo,
					"diff",
					"--no-index",
					"--numstat",
					"-z",
					"--",
					"/dev/null",
					path,
				],
				{ encoding: "utf8" },
			);
			if (result.error || ![0, 1].includes(result.status))
				throw new Error(`无法统计新增文件：${path}`);
			// --no-index -z emits both paths separately; the caller already owns the path.
			const [added, deleted] = result.stdout.split("\t");
			files.push({
				path,
				insertions: added === "-" ? null : Number(added || 0),
				deletions: deleted === "-" ? null : Number(deleted || 0),
			});
		}
	}
	return {
		base_sha: base,
		head_sha: head,
		worktree: Boolean(options.worktree),
		files_changed: files.length,
		insertions: files.reduce((sum, file) => sum + (file.insertions ?? 0), 0),
		deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
		files,
		note: "包含技能文档；排除 .superharness 产物；二进制文件只计文件数。",
	};
}

export function collectReportMetrics(args) {
	const options = parseOptions(args);
	const warnings = [];
	const task = options.taskDir
		? JSON.parse(readFileSync(join(options.taskDir, "task.json"), "utf8"))
		: null;
	const repo = git(options.repo ?? options.taskDir ?? process.cwd(), [
		"rev-parse",
		"--show-toplevel",
	]).trim();
	const context = { repo, options };
	const { events, sources } = scopedEvents(context, warnings);
	if (!options.since)
		warnings.push("未指定本次工作起止时间，耗时、技能和返工统计不生成数字");
	if (options.sessions.length === 0)
		warnings.push("未指定会话，仅使用任务自身记录，未合并项目级技能账本");
	return {
		schema: "to-coder-metrics/2",
		scope: {
			task_id: task?.task_id ?? task?.name ?? null,
			repo,
			sessions: options.sessions,
			since: options.since ?? null,
			until: options.until ?? null,
			sources,
			generated_at: new Date().toISOString(),
		},
		skills: skillUsage(events, warnings),
		duration: duration(events, options),
		rework: rework(events),
		change: changeMetrics(context),
		warnings: [...new Set(warnings)],
	};
}
