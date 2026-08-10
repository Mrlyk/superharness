import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	copyHookScripts,
	copySelectedHookScripts,
} from "../../../src/utils/fs.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sh-hooks-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function makePackageRoot(): string {
	const packageRoot = makeTempDir();
	const distHooks = join(packageRoot, "dist", "hooks");
	mkdirSync(distHooks, { recursive: true });
	for (const f of [
		"session-start.js",
		"pre-tool-use.js",
		"subagent-start.js",
		"subagent-stop.js",
		"user-prompt-submit.js",
		"qoder-user-prompt-submit.js",
	]) {
		writeFileSync(join(distHooks, f), "// built hook");
	}
	return packageRoot;
}

describe("copyHookScripts", () => {
	it("copies the two parent-thread hooks by default", () => {
		const packageRoot = makePackageRoot();
		const dest = join(makeTempDir(), "hooks");
		const copied = copyHookScripts(packageRoot, dest);
		expect(copied).toBe(2);
		expect(existsSync(join(dest, "user-prompt-submit.js"))).toBe(true);
		expect(existsSync(join(dest, "subagent-start.js"))).toBe(false);
		expect(existsSync(join(dest, "qoder-user-prompt-submit.js"))).toBe(false);
	});

	it("copies extra hooks when extraHooks is provided", () => {
		const packageRoot = makePackageRoot();
		const dest = join(makeTempDir(), "hooks");
		const copied = copyHookScripts(packageRoot, dest, {
			extraHooks: ["qoder-user-prompt-submit.js"],
		});
		expect(copied).toBe(3);
		expect(existsSync(join(dest, "qoder-user-prompt-submit.js"))).toBe(true);
	});

	it("removes stale managed hooks that the selected platform no longer uses", () => {
		const packageRoot = makePackageRoot();
		const dest = join(makeTempDir(), "hooks");
		mkdirSync(dest, { recursive: true });
		writeFileSync(join(dest, "pre-tool-use.js"), "// stale managed hook");
		writeFileSync(join(dest, "subagent-start.js"), "// stale managed hook");
		writeFileSync(join(dest, "subagent-stop.js"), "// stale managed hook");
		writeFileSync(join(dest, "user-hook.js"), "// user hook");

		copySelectedHookScripts(packageRoot, dest, {
			hookFiles: ["session-start.js", "user-prompt-submit.js"],
		});

		expect(existsSync(join(dest, "pre-tool-use.js"))).toBe(false);
		expect(existsSync(join(dest, "subagent-start.js"))).toBe(false);
		expect(existsSync(join(dest, "subagent-stop.js"))).toBe(false);
		expect(existsSync(join(dest, "session-start.js"))).toBe(true);
		expect(existsSync(join(dest, "user-hook.js"))).toBe(true);
	});
});

describe("copySelectedHookScripts with referencingConfigs", () => {
	it("keeps a deprecated hook file that a config command still references and warns", () => {
		const packageRoot = makePackageRoot();
		const platformDir = makeTempDir();
		const dest = join(platformDir, "hooks");
		mkdirSync(dest, { recursive: true });
		writeFileSync(join(dest, "subagent-stop.js"), "// stale managed hook");
		const configPath = join(platformDir, "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					SubagentStop: [
						{
							hooks: [
								{
									type: "command",
									command:
										"node .claude/hooks/subagent-stop.js && node my-hook.js",
								},
							],
						},
					],
				},
			}),
		);

		copySelectedHookScripts(packageRoot, dest, {
			hookFiles: ["session-start.js", "user-prompt-submit.js"],
			referencingConfigs: [configPath],
		});

		// 链式用户命令仍引用该脚本：删除会导致每次触发报 Cannot find module
		expect(existsSync(join(dest, "subagent-stop.js"))).toBe(true);
	});

	it("deletes deprecated hook files when configs no longer reference them", () => {
		const packageRoot = makePackageRoot();
		const platformDir = makeTempDir();
		const dest = join(platformDir, "hooks");
		mkdirSync(dest, { recursive: true });
		writeFileSync(join(dest, "subagent-stop.js"), "// stale managed hook");
		const configPath = join(platformDir, "settings.json");
		writeFileSync(
			configPath,
			JSON.stringify({
				hooks: {
					UserPromptSubmit: [
						{ hooks: [{ type: "command", command: "node my-own-hook.js" }] },
					],
				},
			}),
		);

		copySelectedHookScripts(packageRoot, dest, {
			hookFiles: ["session-start.js", "user-prompt-submit.js"],
			referencingConfigs: [configPath],
		});

		expect(existsSync(join(dest, "subagent-stop.js"))).toBe(false);
	});
});
