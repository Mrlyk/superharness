import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { multiselect, select } from "@clack/prompts";
import { expect, it, vi } from "vitest";
import { initCommand } from "../../../src/commands/init.js";
import { createSkillsCommand } from "../../../src/commands/skills.js";

vi.mock("@clack/prompts", () => ({
	confirm: vi.fn(async () => true),
	multiselect: vi.fn(async (options) => options.initialValues),
	select: vi.fn(async () => "global"),
	note: vi.fn(),
}));

it("defaults to global Codex even inside a legacy Qoder project", async () => {
	const root = mkdtempSync(join(tmpdir(), "sh-runtime-interactive-"));
	const cwd = process.cwd();
	const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	try {
		process.chdir(root);
		vi.stubEnv("SUPERHARNESS_HOME", join(root, "state"));
		vi.stubEnv("SUPERHARNESS_USER_HOME", join(root, "user"));
		Object.defineProperty(process.stdin, "isTTY", {
			value: true,
			configurable: true,
		});
		await initCommand.parseAsync([
			"node",
			"init",
			"--platforms",
			"qoder",
			"--skill",
			"batch-grill-me",
		]);
		await createSkillsCommand().parseAsync([
			"node",
			"skills",
			"add",
			"test-driven-development",
		]);
		const manifest = JSON.parse(
			readFileSync(join(root, ".superharness/skills.json"), "utf8"),
		);
		expect(
			manifest.skills
				.map(
					(skill: { name: string; platform: string }) =>
						`${skill.platform}/${skill.name}`,
				)
				.sort(),
		).toEqual(["qoder/batch-grill-me"]);
		const selection = vi.mocked(multiselect).mock.calls.at(-1)?.[0];
		expect(selection?.initialValues).toEqual(["codex"]);
		expect(selection?.options.map((option) => option.value)).toEqual([
			"claude-code",
			"codex",
			"qoder",
			"cursor",
		]);
		expect(
			existsSync(
				join(root, "user/.agents/skills/superharness-test-driven-development"),
			),
		).toBe(true);
		expect(select).not.toHaveBeenCalled();
		expect(existsSync(join(root, "user/.codex/skills"))).toBe(false);
	} finally {
		process.chdir(cwd);
		vi.unstubAllEnvs();
		if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
		else Reflect.deleteProperty(process.stdin, "isTTY");
		log.mockRestore();
		rmSync(root, { recursive: true, force: true });
	}
});
