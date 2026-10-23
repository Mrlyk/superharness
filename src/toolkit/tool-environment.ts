import { writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { shellQuote } from "./bridge.js";
import type { ToolBinding } from "./tool-packages.js";

export function writeToolEnvironment(
	directory: string,
	bindings: ToolBinding[],
	runtimeDir: string,
) {
	if (!bindings.length) return;
	const paths = [
		...new Set([
			...bindings.flatMap((tool) => (tool.binDir ? [tool.binDir] : [])),
			dirname(process.execPath),
			runtimeDir,
		]),
	];
	const lines = [
		"# managed-by: superharness",
		`export PATH=${shellQuote(paths.join(delimiter))}:"$PATH"`,
	];
	writeFileSync(join(directory, "tools.env"), `${lines.join("\n")}\n`, {
		mode: 0o600,
	});
	writeFileSync(
		join(directory, "tools.json"),
		`${JSON.stringify(bindings, null, 2)}\n`,
		{ mode: 0o600 },
	);
}
