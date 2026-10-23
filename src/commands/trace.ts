import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import { logWarn } from "../utils/log.js";

export interface TraceEvent {
	ts: string;
	event: string;
	detail?: string;
	session_id?: string;
	task_id?: string | null;
	ref?: string;
	capability?: string;
	reason_code?: string;
	status?: string;
	verdict?: string;
	reason?: string;
	phase?: string;
	profile?: string;
	from?: string;
	to?: string;
}

export type TraceCategory =
	| "session"
	| "capability"
	| "workspace"
	| "learning"
	| "verification"
	| "review"
	| "handoff"
	| "migration"
	| "legacy"
	| "other";

export function traceCategory(event: TraceEvent): TraceCategory {
	if (
		event.phase ||
		event.profile ||
		event.event === "workflow:start" ||
		event.event === "task:transition" ||
		event.event.startsWith("implement:") ||
		event.event.startsWith("qa:") ||
		event.event.startsWith("e2e:")
	) {
		return "legacy";
	}
	if (
		event.event.startsWith("session:") ||
		event.event === "user:prompt" ||
		event.event === "agent:notification"
	) {
		return "session";
	}
	if (event.event.startsWith("capability:")) return "capability";
	if (event.event.startsWith("workspace:")) return "workspace";
	if (event.event.startsWith("learn:")) return "learning";
	if (
		event.event.startsWith("verification:") ||
		event.event.startsWith("completion:")
	) {
		return "verification";
	}
	if (event.event.startsWith("review:")) return "review";
	if (event.event.startsWith("handoff:")) return "handoff";
	if (event.event.startsWith("migration:")) return "migration";
	return "other";
}

function isAnomaly(event: TraceEvent): boolean {
	const status = event.status?.toLowerCase();
	return (
		event.event.endsWith(":failed") ||
		event.event.endsWith(":error") ||
		status === "fail" ||
		status === "failed" ||
		status === "error" ||
		status === "stale" ||
		event.detail?.includes("blocked") === true
	);
}

export function buildTraceSummary(events: TraceEvent[]): string {
	const counts = new Map<TraceCategory, number>();
	for (const event of events) {
		const category = traceCategory(event);
		counts.set(category, (counts.get(category) ?? 0) + 1);
	}
	const order: TraceCategory[] = [
		"session",
		"capability",
		"workspace",
		"learning",
		"verification",
		"review",
		"handoff",
		"migration",
		"legacy",
		"other",
	];
	const lines = order
		.filter((category) => counts.has(category))
		.map((category) => `${category}: ${counts.get(category)}`);
	const anomalies = events.filter(isAnomaly);
	lines.push(`异常: ${anomalies.length}`);
	for (const event of anomalies) {
		lines.push(
			`- ${event.ts} ${event.event}${event.reason ? ` (${event.reason})` : ""}${event.detail ? `: ${event.detail}` : ""}`,
		);
	}
	return lines.join("\n");
}

function readEvents(path: string): TraceEvent[] {
	if (!existsSync(path)) return [];
	return readFileSync(path, "utf-8")
		.split("\n")
		.flatMap((line) => {
			if (!line.trim()) return [];
			try {
				const event = JSON.parse(line) as TraceEvent;
				return event.ts && event.event ? [event] : [];
			} catch {
				return [];
			}
		});
}

export const traceCommand = new Command("trace")
	.description("按 Runtime 事件类型查看 trace")
	.option("--task <task-id>", "读取指定任务的历史或 3.0 trace")
	.option("--raw", "输出原始事件")
	.action((options: { task?: string; raw?: boolean }) => {
		const projectDir = process.cwd();
		const path = options.task
			? join(projectDir, ".superharness", "tasks", options.task, "trace.jsonl")
			: join(projectDir, ".superharness", "trace.jsonl");
		const events = readEvents(path);
		if (events.length === 0) {
			logWarn(`未找到可读 trace: ${path}`);
			return;
		}
		process.stdout.write(
			options.raw
				? `${events.map((event) => JSON.stringify(event)).join("\n")}\n`
				: `${buildTraceSummary(events)}\n`,
		);
	});
