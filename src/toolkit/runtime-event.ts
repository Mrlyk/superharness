import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InstallContext } from "./state.js";
import { acquireSyncLease } from "./sync-lease.js";

/** Hosts without turn IDs launch duplicate scope hooks together. Coalesce that burst. */
export function claimPromptEvent(
	context: InstallContext,
	key: string,
): boolean {
	const directory = join(context.stateDir, "runtime-events");
	mkdirSync(directory, { recursive: true });
	const path = join(directory, createHash("sha256").update(key).digest("hex"));
	const { lease } = acquireSyncLease(`${path}.lock`);
	if (!lease) return false;
	try {
		const now = Date.now();
		const previous = existsSync(path)
			? Number(readFileSync(path, "utf8"))
			: Number.NaN;
		if (now >= previous && now - previous < 2000) return false;
		writeFileSync(path, String(now), { mode: 0o600 });
		return true;
	} finally {
		lease.close();
	}
}
