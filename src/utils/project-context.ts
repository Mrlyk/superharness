import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Project data follows the working directory, never the skill installation root. */
export function resolveProjectDirectory(directory = process.cwd()): string {
	const explicit = process.env.SUPERHARNESS_PROJECT_ROOT;
	if (explicit) return resolve(explicit);
	const start = resolve(directory);
	const user = resolve(process.env.SUPERHARNESS_USER_HOME || homedir());
	let current = start;
	for (;;) {
		if (current === user || dirname(current) === current) return start;
		if (
			existsSync(join(current, ".superharness")) ||
			existsSync(join(current, ".git"))
		)
			return current;
		current = dirname(current);
	}
}

export function resolveWorkingContext(input: Record<string, unknown>) {
	const cwd =
		typeof input.cwd === "string"
			? input.cwd
			: process.env.CLAUDE_PROJECT_DIR ||
				process.env.CURSOR_PROJECT_DIR ||
				process.cwd();
	const projectDir = resolveProjectDirectory(cwd);
	const roots = Array.isArray(input.workspace_roots)
		? input.workspace_roots
				.filter(
					(root): root is string => typeof root === "string" && root.length > 0,
				)
				.map((root) => resolve(root))
		: [];
	return { projectDir, roots: [...new Set([projectDir, ...roots])] };
}
