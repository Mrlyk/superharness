export interface SearchChoice {
	name: string;
	title: string;
	summary: string;
}
export interface SelectionKey {
	name?: string;
	ctrl?: boolean;
	meta?: boolean;
}

/** 搜索仅过滤视图，隐藏的勾选项不会被悄悄丢弃。 */
export class SearchSelection {
	query = "";
	cursor = 0;
	error = "";
	readonly selected: Set<string>;
	constructor(
		readonly choices: SearchChoice[],
		initial: string[],
	) {
		this.selected = new Set(initial);
	}
	get visible(): SearchChoice[] {
		const terms = this.query
			.normalize("NFKC")
			.toLocaleLowerCase()
			.trim()
			.split(/\s+/)
			.filter(Boolean);
		return this.choices.filter((choice) => {
			const text = `${choice.name} ${choice.title} ${choice.summary}`
				.normalize("NFKC")
				.toLocaleLowerCase();
			return terms.every((term) => text.includes(term));
		});
	}
	get values(): string[] {
		return this.choices
			.filter((choice) => this.selected.has(choice.name))
			.map((choice) => choice.name);
	}
	handle(
		text: string | undefined,
		key: SelectionKey,
	): "continue" | "submit" | "cancel" {
		this.error = "";
		if (key.ctrl && key.name === "c") return "cancel";
		if (key.name === "return" || key.name === "enter") {
			if (this.selected.size) return "submit";
			this.error = "请至少选择一项能力（空格勾选，Ctrl+A 全选）。";
		} else if (key.ctrl && key.name === "a") {
			if (this.selected.size === this.choices.length) this.selected.clear();
			else for (const choice of this.choices) this.selected.add(choice.name);
		} else if (key.name === "up" || key.name === "down") {
			const count = this.visible.length;
			this.cursor = Math.max(
				-1,
				Math.min(count - 1, this.cursor + (key.name === "up" ? -1 : 1)),
			);
		} else if (key.name === "space" || key.name === "tab") {
			if (this.cursor === -1)
				return this.handle(undefined, { name: "a", ctrl: true });
			const choice = this.visible[this.cursor];
			if (choice) {
				if (this.selected.has(choice.name)) this.selected.delete(choice.name);
				else this.selected.add(choice.name);
			}
		} else if (key.name === "escape" || (key.ctrl && key.name === "u")) {
			this.query = "";
			this.cursor = 0;
		} else if (key.name === "backspace" || key.name === "delete") {
			this.query = Array.from(this.query).slice(0, -1).join("");
			this.cursor = 0;
		} else if (
			text &&
			!key.ctrl &&
			!key.meta &&
			!/[\p{Cc}\p{Cf}]/u.test(text)
		) {
			this.query += text;
			this.cursor = 0;
		}
		return "continue";
	}
}
