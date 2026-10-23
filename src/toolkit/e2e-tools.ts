import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { capabilityCatalog, resolveSelection } from "./catalog.js";
import { type SelectionInput, installSelection } from "./install.js";
import type { InstallContext } from "./state.js";

const browserSkills = new Set(["e2e-execute", "playwright-cli", "browser-qa"]);

export function e2eToolsWorkspace(
	packageRoot: string,
	context: InstallContext,
) {
	const source = join(packageRoot, "skills/quality/e2e-execute/toolchain");
	const id = createHash("sha256")
		.update(
			`${JSON.stringify(JSON.parse(readFileSync(join(source, "package.json"), "utf8")), null, 2)}\n`,
		)
		.update(
			`${JSON.stringify(JSON.parse(readFileSync(join(source, "package-lock.json"), "utf8")), null, 2)}\n`,
		)
		.digest("hex");
	return join(
		process.env.SUPERHARNESS_E2E_HOME || join(context.stateDir, "tools/e2e"),
		id,
	);
}

export async function runE2eTools(input: {
	packageRoot: string;
	workspace: string;
	command: "install" | "check" | "cli";
	args?: string[];
	capture?: boolean;
}): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			process.execPath,
			[
				join(input.packageRoot, "skills/quality/e2e-execute/scripts/tools.mjs"),
				input.command,
				input.workspace,
				...(input.args ?? []),
			],
			{
				stdio: ["inherit", input.capture ? "pipe" : "inherit", "pipe"],
				env: {
					...process.env,
					SUPERHARNESS_INSTALL_TTY: process.stderr.isTTY ? "1" : "0",
					SUPERHARNESS_INSTALL_COLUMNS: String(process.stderr.columns || 80),
				},
			},
		);
		let output = "";
		child.stdout?.on("data", (data) => {
			output += data;
		});
		child.stderr?.on("data", (data) => {
			process.stderr.write(data);
		});
		const interrupt = () => child.kill("SIGINT");
		const terminate = () => child.kill("SIGTERM");
		process.once("SIGINT", interrupt);
		process.once("SIGTERM", terminate);
		const cleanup = () => {
			process.off("SIGINT", interrupt);
			process.off("SIGTERM", terminate);
		};
		child.once("error", (error) => {
			cleanup();
			reject(error);
		});
		child.once("close", (code) => {
			cleanup();
			if (code !== 0)
				reject(
					new Error(
						`E2E 工具执行失败（退出码 ${code ?? "未知"}），详情见上方输出。`,
					),
				);
			else resolve(output);
		});
	});
}

export async function installSelectionWithTools(input: SelectionInput) {
	const catalog = capabilityCatalog(input.packageRoot);
	const required = input.platforms.some((platform) =>
		(input.updateOnly
			? catalog.filter((skill) => input.skills.includes(skill.name))
			: resolveSelection(catalog, {
					skills: input.skills,
					platforms: [platform],
				})
		).some((skill) => browserSkills.has(skill.name)),
	);
	if (!required) return installSelection(input);
	const workspace = e2eToolsWorkspace(input.packageRoot, input);
	await runE2eTools({
		packageRoot: input.packageRoot,
		workspace,
		command: "install",
		capture: true,
	});
	return installSelection({ ...input, e2eRuntime: workspace });
}
