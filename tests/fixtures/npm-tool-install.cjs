// 测试替身只模拟 npm 的进程边界，不访问 registry 或用户的全局环境。
const fs = require("node:fs");
const path = require("node:path");
if (process.argv.includes("--version")) {
	console.log("test-npm");
	process.exit(0);
}
const prefix = process.env.NPM_CONFIG_PREFIX || process.env.npm_config_prefix;
if (!prefix)
	throw new Error("Test package manager requires an isolated global prefix");
const args = process.argv.slice(2);
if (process.env.NPM_TRACE)
	fs.appendFileSync(process.env.NPM_TRACE, `${JSON.stringify(args)}\n`);
if (args[0] === "prefix") {
	console.log(prefix);
	process.exit(0);
}
if (args[0] === "root") {
	console.log(path.join(prefix, "lib/node_modules"));
	process.exit(0);
}
if (
	args[0] !== "install" ||
	!args.includes("--global") ||
	args.includes("--prefix")
)
	process.exit(2);
const packages = {
	"chrome-devtools-mcp@1.9.0": {
		name: "chrome-devtools-mcp",
		version: "1.9.0",
		entry: "build/src/bin/chrome-devtools-mcp.js",
		bin: "chrome-devtools-mcp",
	},
};
const item = packages[args.find((arg) => Object.hasOwn(packages, arg))];
if (!item) process.exit(2);
const root = path.join(prefix, "lib/node_modules", item.name);
fs.mkdirSync(path.dirname(path.join(root, item.entry)), { recursive: true });
fs.mkdirSync(path.join(prefix, "bin"), { recursive: true });
fs.writeFileSync(
	path.join(root, "package.json"),
	JSON.stringify({ name: item.name, version: item.version }),
);
fs.writeFileSync(
	path.join(root, item.entry),
	`#!${process.execPath}\nconsole.log(${JSON.stringify(item.version)});`,
	{ mode: 0o755 },
);
const bin = path.join(prefix, "bin", item.bin);
if (!fs.existsSync(bin)) fs.symlinkSync(path.join(root, item.entry), bin);
