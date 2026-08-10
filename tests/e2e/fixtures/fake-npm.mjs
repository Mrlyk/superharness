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

if (args.join(" ") === "install superharness@latest -g") {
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

if (args.join(" ") === "root -g") {
	console.log(process.env.FAKE_NPM_GLOBAL_ROOT);
	process.exit(0);
}

process.exit(64);
