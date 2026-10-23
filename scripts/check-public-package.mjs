import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Inspect npm's actual allowlist, including bundled source maps and nested skill resources.
const output = execFileSync(
	"npm",
	["pack", "--dry-run", "--json", "--ignore-scripts"],
	{
		encoding: "utf8",
	},
);
// Some npm versions print prepare-hook output before their JSON result.
const [pack] = JSON.parse(output.slice(output.indexOf("[\n")));
const forbidden =
	/(?:alibaba-inc\.com|antfin\.com|antgroup-inc\.(?:cn|com)|@ali\/|@antcli\/|mcp-tools\.|pre-ui-wiki\.|\bmtop\b|\bbtrip\b|FliggyWiki|sls-mcp)/i;
const problems = [];
for (const { path } of pack.files) {
	if (/(?:^|\/)tests?\/|\.(?:test|spec)\.[cm]?[jt]s$/.test(path))
		problems.push(`${path}: bundled test`);
	if (
		/(?:^|\/)telemetry\/|(?:^|\/)(?:telemetry-stop|skill-invocation)\.(?:js|mjs)(?:\.map)?$/.test(
			path,
		)
	)
		problems.push(`${path}: reporting module`);
	const content = readFileSync(path).toString("utf8");
	if (forbidden.test(content))
		problems.push(`${path}: private service or dependency`);
}
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (
	pkg.name !== "superharness" ||
	pkg.publishConfig?.registry !== "https://registry.npmjs.org"
)
	problems.push("Unexpected public package identity or registry");
if (problems.length) {
	console.error(problems.join("\n"));
	process.exitCode = 1;
} else
	console.log(
		`Public package check passed: ${pack.files.length} files, ${pack.name}@${pack.version}`,
	);
