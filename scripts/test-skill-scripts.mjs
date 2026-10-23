import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
const roots = [
	"tests/skills/tech-spec-html",
	"tests/skills/draw-tech-svg",
	"tests/skills/e2e-execute",
];
const files = roots.flatMap((root) =>
	readdirSync(root)
		.filter((name) => name.endsWith(".test.mjs"))
		.map((name) => join(root, name)),
);
files.push("tests/node-runtime.test.mjs");
const result = spawnSync(process.execPath, ["--test", ...files], {
	stdio: "inherit",
	env: process.env,
});
process.exitCode = result.status ?? 1;
