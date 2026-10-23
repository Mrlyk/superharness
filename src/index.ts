import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { createContextCommand } from "./commands/context.js";
import { e2eCommand } from "./commands/e2e.js";
import { reviewCommand } from "./commands/review.js";
import { createSkillsCommand } from "./commands/skills.js";
import { taskCommand } from "./commands/task.js";
import { traceCommand } from "./commands/trace.js";
import { updateCommand, updateProjectCommand } from "./commands/update.js";

if (Number(process.versions.node.split(".")[0]) < 20) {
	process.stderr.write(
		`Superharness 需要 Node.js >=20，当前为 ${process.versions.node}。\n请切换到 Node.js 20 或更高版本，再重新运行原命令（例如 superharness skills add）。\n使用 nvm 切换后，如找不到 superharness，请在新 Node 版本下重新安装。\n`,
	);
	process.exit(1);
}

const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };

const program = new Command();

program
	.name("superharness")
	.description("可独立安装的工程能力工具集")
	.version(pkg.version);

program.addCommand(updateCommand);
program.addCommand(createContextCommand(), { hidden: true });
program.addCommand(updateProjectCommand, { hidden: true });
program.addCommand(traceCommand);
program.addCommand(taskCommand);
program.addCommand(e2eCommand);
program.addCommand(reviewCommand);
program.addCommand(createSkillsCommand());

await program.parseAsync();
