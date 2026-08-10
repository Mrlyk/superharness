export interface TaskNotification {
	taskId?: string;
	status?: string;
	detail: string;
	reason?: string;
}

function readTag(source: string, tag: string): string | undefined {
	const match = source.match(
		new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i"),
	);
	const value = match?.[1]
		?.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return value || undefined;
}

/** 识别 Codex/Claude 注入的子 Agent 完成通知，避免将系统消息计作用户返工。 */
export function parseTaskNotification(prompt: string): TaskNotification | null {
	const source = prompt.trim();
	if (!/^<task-notification>/i.test(source)) {
		return null;
	}
	const taskId = readTag(source, "task-id");
	const status = readTag(source, "status")?.toLowerCase();
	const summary = readTag(source, "summary");
	const identity = taskId ?? "agent";
	const state = status ?? "notification";
	const detail = summary
		? `${identity} ${state}: ${summary}`
		: `${identity} ${state}`;
	const providerCode = summary?.match(
		/\b(?:HTTP(?:\s+(?:status|error))?|API(?:\s+error)?|status(?:\s+code)?)\s*[:=]?\s*([45]\d{2})\b/i,
	)?.[1];
	const reason =
		status === "failed"
			? providerCode
				? `provider-${providerCode}`
				: "agent-failed"
			: undefined;
	return { taskId, status, detail, reason };
}

export function isTaskNotificationDetail(detail?: string): boolean {
	return typeof detail === "string" && parseTaskNotification(detail) !== null;
}
