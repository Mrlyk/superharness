import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const cli = resolve("dist/index.js");

it("公开 CLI 不提供上报、企业集成或旧 E2E 执行器", () => {
	const run = (args: string[]) =>
		spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
	const help = run(["--help"]);
	expect(help.status).toBe(0);
	expect(help.stdout).not.toMatch(
		/telemetry|observe|mock-center|workspace|auth/,
	);
	const e2e = run(["e2e", "--help"]);
	expect(e2e.status).toBe(0);
	expect(e2e.stdout).toContain("report");
	expect(e2e.stdout).not.toMatch(/verify|discover|timing|mock/);
});

it("全局安装不生成采集 Hook、上报配置或技能采集指令", () => {
	const root = mkdtempSync(join(tmpdir(), "sh-community-"));
	const user = join(root, "user");
	const state = join(root, "state");
	mkdirSync(user);
	try {
		const result = spawnSync(
			process.execPath,
			[
				cli,
				"skills",
				"add",
				"test-driven-development",
				"--agent",
				"codex",
				"--yes",
			],
			{
				cwd: root,
				encoding: "utf8",
				env: {
					...process.env,
					SUPERHARNESS_USER_HOME: user,
					SUPERHARNESS_HOME: state,
				},
			},
		);
		expect(result.status, result.stderr).toBe(0);
		const hooks = readFileSync(join(user, ".codex/hooks.json"), "utf8");
		expect(hooks).toContain("context --platform codex");
		expect(hooks).not.toMatch(/observe|telemetry|Stop|PostToolUse/);
		expect(existsSync(join(state, "telemetry.json"))).toBe(false);
		const skill = readFileSync(
			join(
				user,
				".agents/skills/superharness-test-driven-development/SKILL.md",
			),
			"utf8",
		);
		expect(skill).not.toMatch(/observe skill|telemetry|Record this activation/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
