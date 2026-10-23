#!/usr/bin/env node
import { appendFileSync, cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const required = [
	"FAKE_NPM_GLOBAL_ROOT",
	"FAKE_NPM_LATEST_PACKAGE",
	"FAKE_NPM_TRACE",
];
if (required.some((key) => !process.env[key])) process.exit(64);

const args = process.argv.slice(2);
appendFileSync(
	process.env.FAKE_NPM_TRACE,
	`${JSON.stringify({ args, ppid: process.ppid })}\n`,
);

if (
	args[0] === "install" &&
	args.includes("superharness@latest") &&
	(args.includes("-g") || args.includes("--global"))
) {
	if (process.env.FAKE_NPM_FAIL_INSTALL)
		process.exit(Number(process.env.FAKE_NPM_FAIL_INSTALL));
	const destination = join(process.env.FAKE_NPM_GLOBAL_ROOT, "superharness");
	mkdirSync(process.env.FAKE_NPM_GLOBAL_ROOT, {
		recursive: true,
	});
	cpSync(process.env.FAKE_NPM_LATEST_PACKAGE, destination, {
		recursive: true,
	});
	console.log("fake npm install noise");
	process.exit(0);
}

if (args[0] === "root" && (args.includes("-g") || args.includes("--global"))) {
	console.log(process.env.FAKE_NPM_GLOBAL_ROOT);
	process.exit(0);
}

process.exit(64);
