import { applyEdits, modify } from "jsonc-parser";

function edit(content: string, path: (string | number)[], value: unknown) {
	return applyEdits(
		content,
		modify(content, path, value, {
			formattingOptions: { insertSpaces: true, tabSize: 2 },
		}),
	);
}

/** 仅移除自己的 hook，再追加当前入口，保留其他 hook 子树的注释。 */
export function mergeHookEvent(
	source: string,
	input: {
		event: string;
		entries: unknown[];
		command: string;
		cursor: boolean;
		append?: unknown;
		empty: boolean;
	},
) {
	if (!input.entries.length && input.append === undefined) return source;
	let content = source;
	const path = ["hooks", input.event];
	for (let index = input.entries.length - 1; index >= 0; index--) {
		const entry = input.entries[index] as {
			command?: string;
			hooks?: { command?: string }[];
		};
		if (input.cursor) {
			if (entry?.command === input.command)
				content = edit(content, [...path, index], undefined);
		} else if (Array.isArray(entry?.hooks)) {
			const owned = entry.hooks.flatMap((hook, i) =>
				hook.command === input.command ? [i] : [],
			);
			if (owned.length && owned.length === entry.hooks.length)
				content = edit(content, [...path, index], undefined);
			else
				for (const i of owned.reverse())
					content = edit(content, [...path, index, "hooks", i], undefined);
		}
	}
	if (input.empty) return edit(content, path, undefined);
	if (input.append !== undefined) {
		if (!input.entries.length) return edit(content, path, [input.append]);
		return edit(content, [...path, -1], input.append);
	}
	return content;
}
