import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Command } from "commander";

// npm owns the CLI installation; the newly installed CLI refreshes managed skills.
export function createNpmUpdateCommand(): Command {
	return new Command("update")
		.description("通过 npm 升级 CLI 并更新已安装技能")
		.option("-p, --project [path]", "更新当前或指定项目；默认更新全局技能")
		.option(
			"-a, --agent <agent>",
			"仅更新指定宿主，可重复",
			(value, prior: string[]) => [...prior, value],
			[],
		)
		.option("-y, --yes", "非交互更新")
		.action(
			(options: {
				project?: string | boolean;
				agent: string[];
				yes?: boolean;
			}) => {
				const cwd = options.project
					? resolve(
							typeof options.project === "string"
								? options.project
								: process.cwd(),
						)
					: process.cwd();
				const installed = spawnSync(
					"npm",
					[
						"install",
						"--global",
						"superharness@latest",
						"--registry=https://registry.npmjs.org",
					],
					{ stdio: "inherit" },
				);
				if (installed.error) throw installed.error;
				if (installed.status !== 0) {
					process.exitCode = installed.status ?? 1;
					return;
				}
				const root = spawnSync("npm", ["root", "--global"], {
					encoding: "utf8",
				});
				if (root.error || root.status !== 0 || !root.stdout.trim())
					throw new Error("无法读取 npm 全局包目录。");
				const entry = join(root.stdout.trim(), "superharness/dist/index.js");
				if (!existsSync(entry)) throw new Error("升级后的 CLI 入口不存在。");
				const legacy =
					options.project && existsSync(join(cwd, ".superharness/config.yaml"));
				const args = legacy
					? ["__update-project"]
					: [
							"skills",
							"update",
							...(options.project ? ["--project", cwd] : []),
						];
				if (legacy && options.agent.length)
					args.push("--platforms", options.agent.join(","));
				if (!legacy)
					for (const agent of options.agent) args.push("--agent", agent);
				if (options.yes) args.push("--yes");
				const result = spawnSync(process.execPath, [entry, ...args], {
					cwd,
					stdio: "inherit",
				});
				if (result.error) throw result.error;
				process.exitCode = result.status ?? 1;
			},
		);
}
