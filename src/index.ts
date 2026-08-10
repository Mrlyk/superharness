import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { e2eCommand } from "./commands/e2e.js";
import { initCommand } from "./commands/init.js";
import { qaCommand } from "./commands/qa.js";
import { reviewCommand } from "./commands/review.js";
import { taskCommand } from "./commands/task.js";
import { telemetryCommand } from "./commands/telemetry.js";
import { traceCommand } from "./commands/trace.js";
import { updateCommand } from "./commands/update.js";

const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };

const program = new Command();

program
	.name("superharness")
	.description("与 AI 工具无关的软件工程工作流引擎")
	.version(pkg.version);

program.addCommand(initCommand);
program.addCommand(updateCommand);
program.addCommand(traceCommand);
program.addCommand(taskCommand);
program.addCommand(e2eCommand);
program.addCommand(qaCommand);
program.addCommand(reviewCommand);
program.addCommand(telemetryCommand);

await program.parseAsync();
