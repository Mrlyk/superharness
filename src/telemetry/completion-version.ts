interface CompletionTask {
	phase?: string;
	completed_at?: string;
}

function parseTimestamp(value: string | undefined): number | null {
	if (!value) return null;
	const timestamp = Date.parse(value);
	return Number.isNaN(timestamp) ? null : timestamp;
}

/** 完成水位只由合法完成时间决定，避免 mtime 变化引发重复上报。 */
export function completionVersion(task: CompletionTask): string | null {
	if (task.phase !== "complete") return null;
	const timestamp = parseTimestamp(task.completed_at);
	return timestamp === null
		? null
		: `completed:${new Date(timestamp).toISOString()}`;
}

/** 在同毫秒或时钟回拨时，将完成时间严格推进一毫秒。 */
export function nextCompletionTimestamp(input: {
	now: string;
	previous?: string;
}): string {
	const now = parseTimestamp(input.now);
	if (now === null) throw new Error("Invalid completion timestamp");
	const previous = parseTimestamp(input.previous);
	return new Date(
		previous !== null && now <= previous ? previous + 1 : now,
	).toISOString();
}
