import { stripVTControlCharacters } from "node:util";

function width(text) {
	return Array.from(text).reduce(
		(sum, char) => sum + (char.codePointAt(0) > 255 ? 2 : 1),
		0,
	);
}

function clipped(text, columns) {
	let result = "";
	for (const char of text) {
		if (width(result + char) > columns - 1) return `${result}…`;
		result += char;
	}
	return result;
}

/** Diagnostics stay on stderr; the parent explicitly forwards its terminal capability. */
export async function installationStep(label, action, options = {}) {
	const write = options.write ?? ((text) => process.stderr.write(text));
	const tty =
		options.isTTY ??
		(process.env.SUPERHARNESS_INSTALL_TTY !== undefined
			? process.env.SUPERHARNESS_INSTALL_TTY === "1"
			: Boolean(process.stderr.isTTY));
	const columns = () =>
		Math.max(
			20,
			Number(
				options.columns ||
					process.stderr.columns ||
					process.env.SUPERHARNESS_INSTALL_COLUMNS,
			) || 80,
		) - 1;
	const started = Date.now();
	let percent;
	let pending = "";
	let partialLine = false;
	const status = (message, done = false) => {
		const elapsed = Math.floor((Date.now() - started) / 1000);
		if (!tty) {
			write(
				`${partialLine ? "\n" : ""}Superharness · ${label}，${message}（已用 ${elapsed} 秒）\n`,
			);
			partialLine = false;
			return;
		}
		const filled = Math.floor((percent ?? 0) / 10);
		const progress =
			percent === undefined || done
				? message
				: `[${"#".repeat(filled)}${"-".repeat(10 - filled)}] ${percent}%`;
		const suffix = ` ${progress} · ${elapsed}s`;
		const title = clipped(label, Math.max(1, columns() - width(suffix)));
		write(
			`\r\u001b[2K${clipped(title + suffix, columns())}${done ? "\n" : ""}`,
		);
	};
	const line = (text) => {
		const plain = stripVTControlCharacters(text);
		// Playwright's piped downloader reports genuine byte progress in this format.
		const match = /^\|[^|]*\|\s*(\d+)% of .+\s*$/.exec(plain);
		if (match && Number(match[1]) <= 100) {
			percent = Number(match[1]);
			status("进行中");
		} else {
			// A new log line may start the next archive/extraction; don't retain its predecessor's percentage.
			percent = undefined;
			write(`\r\u001b[2K${text}\n`);
			status("进行中");
		}
	};
	const output = (text) => {
		if (!text) return;
		if (!tty) {
			write(text);
			partialLine = !text.endsWith("\n");
			return;
		}
		pending += text;
		const lines = pending.split(/\r\n|[\r\n]/);
		pending = lines.pop() ?? "";
		for (const text of lines) if (text) line(text);
		// Bound buffering for tools emitting long diagnostics without newlines.
		if (pending.length > 8192) {
			line(pending);
			pending = "";
		}
	};
	const finish = (message) => {
		if (pending) line(pending);
		status(message, true);
	};
	status("进行中");
	const timer = tty ? setInterval(() => status("进行中"), 1000) : undefined;
	timer?.unref?.();
	try {
		const result = await action(output);
		finish("完成");
		return result;
	} catch (error) {
		finish("失败");
		throw error;
	} finally {
		clearInterval(timer);
	}
}
