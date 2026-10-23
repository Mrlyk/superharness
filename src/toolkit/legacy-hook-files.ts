import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import history from "./legacy-hook-digests.json";
import type { InstallContext } from "./state.js";
import { type FileChange, assertSafeTarget } from "./transaction.js";

/** Remove a legacy script only when its bytes match the bundled managed copy. */
export function legacyHookFiles(
	context: InstallContext,
	packageRoot: string,
	configs: FileChange[],
): FileChange[] {
	const result: FileChange[] = [];
	for (const config of configs) {
		for (const name of [
			"session-start",
			"user-prompt-submit",
			"qoder-user-prompt-submit",
			"telemetry-stop",
			"skill-invocation",
		]) {
			if (config.content?.includes(`${name}.js`)) continue;
			for (const extension of ["js", "js.map"]) {
				const target = join(
					dirname(config.target),
					"hooks",
					`${name}.${extension}`,
				);
				const source = join(packageRoot, "dist/hooks", `${name}.${extension}`);
				if (!existsSync(target)) continue;
				assertSafeTarget(context.projectDir, target);
				const original = readFileSync(target, "utf8");
				const known =
					(history.files as Record<string, string[]>)[`${name}.${extension}`] ||
					[];
				if (
					(existsSync(source) && original === readFileSync(source, "utf8")) ||
					known.includes(createHash("sha256").update(original).digest("hex"))
				)
					result.push({ target, expectedContent: original });
				else if (extension === "js")
					throw new Error(
						`旧 Hook 内容无法核对，已保留；请先处理冲突: ${target}`,
					);
			}
		}
	}
	return result;
}
