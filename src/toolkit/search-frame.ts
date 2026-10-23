import pc from "picocolors";
import type { SearchSelection } from "./search-selection.js";

function cellWidth(character: string): number {
	if (/\p{Mark}/u.test(character)) return 0;
	const code = character.codePointAt(0) ?? 0;
	return code >= 0x1100 &&
		(code <= 0x115f ||
			(code >= 0x2e80 && code <= 0xa4cf) ||
			(code >= 0xac00 && code <= 0xd7a3) ||
			(code >= 0xf900 && code <= 0xfaff) ||
			(code >= 0xfe10 && code <= 0xfe6f) ||
			(code >= 0xff01 && code <= 0xff60) ||
			(code >= 0xffe0 && code <= 0xffe6) ||
			code >= 0x1f000)
		? 2
		: 1;
}

function plain(text: string): string {
	return text
		.replace(/[\p{Cc}\p{Cf}]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function clip(text: string, columns: number): string {
	const chars = Array.from(text.replace(/[\p{Cc}\p{Cf}]/gu, " "));
	let width = 0;
	let value = "";
	for (const [index, character] of chars.entries()) {
		const next = width + cellWidth(character);
		if (next > columns || (next === columns && index < chars.length - 1))
			return `${value}…`;
		width = next;
		value += character;
	}
	return value;
}

function detailLines(text: string, columns: number): string[] {
	const chars = Array.from(plain(text));
	let width = 0;
	let end = 0;
	while (end < chars.length) {
		const size = cellWidth(chars[end] ?? "");
		if (width + size > columns) break;
		width += size;
		end++;
	}
	return [
		chars.slice(0, end).join(""),
		clip(chars.slice(end).join(""), columns),
	];
}

/** Compact list and fixed detail pane, following vercel-labs/skills' interaction. */
export function searchFrame(
	state: SearchSelection,
	terminal: { columns: number; rows: number },
): string[] {
	const columns = Math.max(8, terminal.columns - 1);
	const showDetail = terminal.rows >= 15;
	const limit = Math.max(
		1,
		Math.min(20, terminal.rows - 8 - (showDetail ? 3 : 0)),
	);
	const visible = state.visible;
	const start = Math.max(
		0,
		Math.min(state.cursor - Math.floor(limit / 2), visible.length - limit),
	);
	const count = state.selected.size;
	const checkbox =
		count === 0 ? "[ ]" : count === state.choices.length ? "[x]" : "[-]";
	const all = clip(
		`│ ${state.cursor === -1 ? ">" : " "} ${checkbox} 全选全部能力 (${count}/${state.choices.length})`,
		columns,
	);
	const lines = [
		pc.green(clip("◆ 选择要安装的能力", columns)),
		clip(`│ 搜索：${state.query || "输入名称或用途"}`, columns),
		pc.dim(clip("│ ↑↓移动 空格勾选 Enter确认", columns)),
		state.cursor === -1 ? pc.cyan(all) : all,
	];
	for (const [index, choice] of visible.slice(start, start + limit).entries()) {
		const active = index + start === state.cursor;
		const label = clip(
			`│ ${active ? ">" : " "} [${state.selected.has(choice.name) ? "x" : " "}] ${choice.title} (${choice.name})`,
			columns,
		);
		lines.push(active ? pc.cyan(label) : label);
	}
	if (!visible.length)
		lines.push(clip("│ 无匹配结果，按 Esc 清除搜索", columns));
	lines.push(
		pc.dim(
			clip(
				`│ ↑ ${start} 项 · ↓ ${Math.max(0, visible.length - start - limit)} 项 · 共 ${visible.length} 项`,
				columns,
			),
		),
	);
	if (showDetail) {
		const current = visible[state.cursor];
		const description =
			state.cursor === -1
				? "空格全选或清空全部能力，包含搜索结果之外的能力。"
				: (current?.summary ?? "退格修改关键词，或按 Esc 清除搜索。");
		lines.push(
			pc.dim(clip(`│ 用途${current ? ` · ${current.name}` : ""}`, columns)),
		);
		lines.push(
			...detailLines(description, columns - 3).map((line) =>
				pc.dim(`│  ${line}`),
			),
		);
	}
	lines.push(
		state.error
			? pc.yellow(clip(`│ ${state.error}`, columns))
			: clip(`│ 已选 ${count} 项 · 默认核心研发与 E2E，可增减`, columns),
		pc.dim(clip("└ Esc清搜索 Ctrl+A全选 Ctrl+C取消", columns)),
	);
	return lines;
}

export function searchResult(
	state: SearchSelection,
	columns: number,
): string[] {
	return [
		pc.green(`◇ 已选择 ${state.selected.size} 项能力`),
		pc.dim(
			clip(
				`│ ${state.choices
					.filter((choice) => state.selected.has(choice.name))
					.map((choice) => choice.title)
					.join("、")}`,
				Math.max(8, columns - 1),
			),
		),
	];
}
