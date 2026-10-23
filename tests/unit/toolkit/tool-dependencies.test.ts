import { spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	installSelection,
	removeSelection,
} from "../../../src/toolkit/install.js";
import { bindMcpCommands } from "../../../src/toolkit/mcp-config.js";

import { fakeNpmPath } from "../../helpers/tool-environment.js";

const roots: string[] = [];
function put(path: string, content: string) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content);
}
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "sh-tools-"));
	roots.push(root);
	const packageRoot = join(root, "package");
	put(join(packageRoot, "package.json"), '{"version":"3.2.0"}');
	mkdirSync(join(packageRoot, "scripts"));
	for (const file of ["install-cli-dependencies.mjs", "cli-dependencies.json"])
		cpSync(
			join(process.cwd(), "scripts", file),
			join(packageRoot, "scripts", file),
		);
	put(
		join(packageRoot, "skills", "quality", "fixture-tools", "SKILL.md"),
		"---\nname: fixture-tools\ndescription: Query logs\nrequires: []\ntools: []\n---\nQuery logs.\n",
	);
	return {
		packageRoot,
		projectDir: join(root, "project"),
		userDir: join(root, "user"),
		stateDir: join(root, "state"),
		scope: "project" as const,
		platforms: ["codex"] as const,
		skills: ["fixture-tools"],
	};
}
afterEach(() => {
	vi.unstubAllEnvs();
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

describe("capability tool dependencies", () => {
	it("escapes package-backed MCP command paths while binding configs", () => {
		const command = String.raw`C:\Program Files\Superharness`;
		const [change] = bindMcpCommands(
			[
				{
					target: "config.json",
					content:
						'{"mcpServers":{"chrome-devtools-mcp":{"command":"__SUPERHARNESS_MCP_COMMAND_chrome-devtools-mcp__"}}}',
				},
			],
			[
				{
					id: "chrome-devtools-mcp",
					status: "installed",
					binDir: command,
				},
			],
		);
		expect(
			JSON.parse(change.content ?? "").mcpServers["chrome-devtools-mcp"]
				.command,
		).toContain(command);
	});
	it("does not treat an internal MCP placeholder in user config as equivalent", () => {
		const input = {
			...fixture(),
			packageRoot: process.cwd(),
			skills: ["chrome-devtools-debugging"],
		};
		const path = join(input.projectDir, ".codex/config.toml");
		const prior =
			'[mcp_servers.chrome-devtools-mcp]\ncommand = "__SUPERHARNESS_MCP_COMMAND_chrome-devtools-mcp__"\nargs = ["--no-performance-crux", "--no-usage-statistics"]\n';
		put(path, prior);
		expect(() => installSelection(input)).toThrow(/已有不同配置/);
		expect(readFileSync(path, "utf8")).toBe(prior);
	});
	it("installs and registers the pinned Chrome DevTools MCP with privacy defaults", () => {
		const input = {
			...fixture(),
			packageRoot: process.cwd(),
			skills: ["chrome-devtools-debugging"],
			platforms: ["codex", "claude-code", "cursor", "qoder"] as const,
		};
		fakeNpmPath(input.userDir);
		vi.stubEnv("PATH", join(input.userDir, "tool-bin"));
		const manifest = installSelection(input);
		const config = readFileSync(
			join(input.projectDir, ".codex/config.toml"),
			"utf8",
		);
		expect(config).toContain("[mcp_servers.chrome-devtools-mcp]");
		expect(config).toContain(
			`command = "${join(input.userDir, "global/bin/chrome-devtools-mcp")}"`,
		);
		expect(config).toContain("--no-performance-crux");
		expect(config).toContain("--no-usage-statistics");
		expect(config).toContain("startup_timeout_sec = 120");
		for (const path of [".mcp.json", ".cursor/mcp.json"]) {
			const server = JSON.parse(
				readFileSync(join(input.projectDir, path), "utf8"),
			).mcpServers["chrome-devtools-mcp"];
			expect(server).toEqual({
				command: join(input.userDir, "global/bin/chrome-devtools-mcp"),
				args: ["--no-performance-crux", "--no-usage-statistics"],
			});
		}
		expect(manifest.tools).toContainEqual(
			expect.objectContaining({
				id: "chrome-devtools-mcp",
				status: "installed",
			}),
		);
	});
	it("preserves a user's skill edit made while npm is running", () => {
		const input = fixture();
		installSelection(input);
		const target = join(
			input.projectDir,
			".agents/skills/superharness-fixture-tools/SKILL.md",
		);
		const source = join(
			input.packageRoot,
			"skills/quality/fixture-tools/SKILL.md",
		);
		put(
			source,
			readFileSync(source, "utf8").replace(
				"tools: []",
				"tools: [chrome-devtools-mcp]",
			),
		);
		const manager = join(input.userDir, "bin/npm");
		put(
			manager,
			`#!${process.execPath}\nprocess.env.NPM_CONFIG_PREFIX=${JSON.stringify(join(input.userDir, "global"))};require(${JSON.stringify(join(process.cwd(), "tests/fixtures/npm-tool-install.cjs"))});require('node:fs').writeFileSync(${JSON.stringify(target)}, 'user edit during installation');`,
		);
		chmodSync(manager, 0o700);
		vi.stubEnv("PATH", dirname(manager));
		expect(() => installSelection(input)).toThrow(/安装过程中已被修改/);
		expect(readFileSync(target, "utf8")).toBe("user edit during installation");
	});
	it("rolls back skill and MCP changes when the package process fails", () => {
		const input = fixture();
		const source = join(
			input.packageRoot,
			"skills/quality/fixture-tools/SKILL.md",
		);
		put(
			source,
			readFileSync(source, "utf8").replace(
				"tools: []",
				"tools: [chrome-devtools-mcp]",
			),
		);
		const npm = join(input.userDir, "bin/npm");
		put(npm, "#!/bin/sh\nexit 41\n");
		chmodSync(npm, 0o700);
		vi.stubEnv("PATH", dirname(npm));
		expect(() => installSelection(input)).toThrow(/全局 CLI 准备失败/);
		expect(existsSync(join(input.projectDir, ".codex/config.toml"))).toBe(
			false,
		);
		expect(
			existsSync(join(input.projectDir, ".superharness/skills.json")),
		).toBe(false);
		expect(
			readdirSync(input.stateDir).some((name) =>
				name.startsWith("install-stage-"),
			),
		).toBe(false);
	});
	it("reuses an existing user CLI without installing packages", () => {
		const input = fixture();
		const source = join(
			input.packageRoot,
			"skills/quality/fixture-tools/SKILL.md",
		);
		put(
			source,
			readFileSync(source, "utf8").replace(
				"tools: []",
				"tools: [chrome-devtools-mcp]",
			),
		);
		const bin = join(input.userDir, "bin/chrome-devtools-mcp");
		put(bin, "#!/bin/sh\necho 1.9.0\n");
		chmodSync(bin, 0o700);
		vi.stubEnv("PATH", dirname(bin));
		const result = installSelection(input);
		expect(result.tools?.[0]).toMatchObject({
			id: "chrome-devtools-mcp",
			status: "reused",
			binDir: dirname(bin),
		});
		expect(existsSync(join(input.stateDir, "tools"))).toBe(false);
	});
	it.each(['model = "before"\n', '[mcp_servers.other]\ncommand = "other"\n'])(
		"preserves config edited by another process while npm runs",
		(prior) => {
			const input = fixture();
			const source = join(
				input.packageRoot,
				"skills/quality/fixture-tools/SKILL.md",
			);
			put(
				source,
				readFileSync(source, "utf8").replace(
					"tools: []",
					"tools: [chrome-devtools-mcp]",
				),
			);
			const config = join(input.projectDir, ".codex/config.toml");
			put(config, prior);
			const npm = join(input.userDir, "bin/npm");
			const fixtureScript = join(
				process.cwd(),
				"tests/fixtures/npm-tool-install.cjs",
			);
			put(
				npm,
				`#!${process.execPath}\nprocess.env.NPM_CONFIG_PREFIX=${JSON.stringify(join(input.userDir, "global"))}; require(${JSON.stringify(fixtureScript)}); require('node:fs').writeFileSync(${JSON.stringify(config)}, 'model = "manual edit"\\n');`,
			);
			chmodSync(npm, 0o700);
			vi.stubEnv("PATH", dirname(npm));
			expect(() => installSelection(input)).toThrow(/安装过程中已被修改/);
			expect(readFileSync(config, "utf8")).toBe('model = "manual edit"\n');
			expect(
				existsSync(join(input.projectDir, ".superharness/skills.json")),
			).toBe(false);
		},
	);
	it("installs a missing CLI globally and makes it callable by the installed skill", () => {
		const input = fixture();
		const source = join(
			input.packageRoot,
			"skills/quality/fixture-tools/SKILL.md",
		);
		put(
			source,
			readFileSync(source, "utf8").replace(
				"tools: []",
				"tools: [chrome-devtools-mcp]",
			),
		);
		fakeNpmPath(input.userDir);
		vi.stubEnv("PATH", join(input.userDir, "tool-bin"));
		installSelection(input);
		const environment = join(
			input.projectDir,
			".agents/skills/superharness-fixture-tools/tools.env",
		);
		expect(existsSync(environment)).toBe(true);
		const run = spawnSync(
			"/bin/sh",
			["-c", `. '${environment}'; chrome-devtools-mcp --version`],
			{ encoding: "utf8" },
		);
		expect(run.status, run.stderr).toBe(0);
		expect(run.stdout.trim()).toBe("1.9.0");
		expect(
			existsSync(
				join(input.userDir, "global/lib/node_modules/chrome-devtools-mcp"),
			),
		).toBe(true);
		expect(existsSync(join(input.stateDir, "tools"))).toBe(false);
		expect(existsSync(join(input.projectDir, "node_modules"))).toBe(false);
		expect(existsSync(join(input.userDir, "node_modules"))).toBe(false);
	});
});
