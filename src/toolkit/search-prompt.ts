import { writeSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { emitKeypressEvents } from "node:readline";
import { defaultCapabilities } from "./default-selection.js";
import { searchFrame, searchResult } from "./search-frame.js";
import {
	type SearchChoice,
	SearchSelection,
	type SelectionKey,
} from "./search-selection.js";

export function searchCapabilities(
	choices: SearchChoice[],
): Promise<string[] | symbol> {
	const state = new SearchSelection(choices, defaultCapabilities(choices));
	return new Promise((resolve, reject) => {
		const wasRaw = stdin.isRaw;
		let rendered = 0;
		let completed = false;
		let cleaned = false;
		let outputBroken = false;
		const cleanup = () => {
			if (cleaned) return;
			cleaned = true;
			// Keep error handlers installed until terminal restoration finishes.
			try {
				stdin.setRawMode(Boolean(wasRaw));
			} catch {
				/* The terminal may already be closed. */
			}
			stdin.pause();
			if (!outputBroken) {
				try {
					writeSync(stdout.fd, "\u001b[?25h");
				} catch {
					/* A closed output cannot restore a cursor. */
				}
			}
			stdin.off("keypress", onKey);
			stdin.off("end", onEnd);
			stdin.off("close", onEnd);
			stdin.off("error", onInputError);
			stdout.off("resize", render);
			stdout.off("error", onOutputError);
			process.off("exit", onExit);
			for (const [name, handler] of Object.entries(signals))
				process.off(name, handler);
		};
		const finish = (value?: string[] | symbol, error?: Error) => {
			if (completed) return;
			completed = true;
			cleanup();
			if (error) reject(error);
			else resolve(value ?? Symbol("cancel"));
		};
		const render = (result?: "submit" | "cancel") => {
			if (completed) return;
			try {
				const clear = rendered ? `\u001b[${rendered}F\u001b[J` : "";
				const lines =
					result === "submit"
						? searchResult(state, stdout.columns || 80)
						: result === "cancel"
							? ["已取消选择能力。"]
							: searchFrame(state, {
									columns: stdout.columns || 80,
									rows: stdout.rows || 24,
								});
				stdout.write(`${clear}${lines.join("\n")}\n`);
				rendered = lines.length;
			} catch (error) {
				finish(
					undefined,
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		};
		const onKey = (text: string | undefined, key: SelectionKey) => {
			try {
				const action = state.handle(text, key);
				if (action === "continue") render();
				else {
					render(action);
					finish(action === "cancel" ? Symbol("cancel") : state.values);
				}
			} catch (error) {
				finish(
					undefined,
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		};
		const onEnd = () => finish(Symbol("cancel"));
		const onInputError = (error: Error) => finish(undefined, error);
		const onOutputError = (error: Error) => {
			outputBroken = true;
			finish(undefined, error);
		};
		const onExit = () => {
			completed = true;
			cleanup();
		};
		const terminate = (code: number) => {
			onExit();
			process.exit(code);
		};
		const signals = {
			SIGTERM: () => terminate(143),
			SIGHUP: () => terminate(129),
			SIGINT: () => terminate(130),
		};
		stdin.on("keypress", onKey);
		stdin.on("end", onEnd);
		stdin.on("close", onEnd);
		stdin.on("error", onInputError);
		stdout.on("resize", render);
		stdout.on("error", onOutputError);
		process.once("exit", onExit);
		for (const [name, handler] of Object.entries(signals))
			process.once(name, handler);
		try {
			emitKeypressEvents(stdin);
			stdin.setRawMode(true);
			if (completed) return;
			stdin.resume();
			stdout.write("\u001b[?25l");
			render();
		} catch (error) {
			finish(
				undefined,
				error instanceof Error ? error : new Error(String(error)),
			);
		}
	});
}
