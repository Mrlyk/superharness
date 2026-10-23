#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import {
	constants,
	accessSync,
	readFileSync,
	realpathSync,
	statSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";

const catalog = JSON.parse(
	readFileSync(new URL("./cli-dependencies.json", import.meta.url), "utf8"),
);
const environment = {
	...process.env,
	PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
};
let preparedManager;

function executable(path) {
	try {
		accessSync(path, constants.X_OK);
		return statSync(path).isFile();
	} catch {
		return false;
	}
}
function onPath(name) {
	return (process.env.PATH ?? "")
		.split(delimiter)
		.map((part) => join(part, name))
		.find(executable);
}
function run(command, args) {
	return spawnSync(command, args, {
		env: environment,
		encoding: "utf8",
		timeout: args[0] === "install" ? 180000 : 10000,
	});
}
function versionReady(output, minimum, exact = false) {
	if (typeof output !== "string") return false;
	const actual = output.match(/\b(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?/);
	if (!actual || actual[4]) return false;
	const expected = minimum.split(".").map(Number);
	if (exact)
		return expected.every((part, index) => Number(actual[index + 1]) === part);
	for (let index = 0; index < 3; index++) {
		const difference = Number(actual[index + 1]) - expected[index];
		if (difference) return difference > 0;
	}
	return true;
}
function ready(path, tool) {
	if (!path || !executable(path)) return false;
	const root = packageRoot(path, tool);
	if (root) {
		const meta = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
		return (
			versionReady(meta.version, tool.version, tool.exact) &&
			run(path, ["--help"]).status === 0
		);
	}
	const result = run(path, tool.bin.versionArgs);
	return (
		result.status === 0 && versionReady(result.stdout, tool.version, tool.exact)
	);
}
function packageRoot(command, tool) {
	let path = dirname(realpathSync(command));
	while (path !== dirname(path)) {
		try {
			if (
				JSON.parse(readFileSync(join(path, "package.json"), "utf8")).name ===
				tool.package
			)
				return path;
		} catch {
			/* 继续查找可执行文件所属的包。 */
		}
		path = dirname(path);
	}
	return undefined;
}
function binding(command, tool, status) {
	return {
		id: tool.id,
		status,
		binDir: dirname(command),
		packageRoot: packageRoot(command, tool),
		authorization: tool.authorization,
	};
}
function globalLocation(manager) {
	const prefix = run(manager, ["prefix", "--global"]);
	const root = run(manager, ["root", "--global"]);
	if (
		prefix.status !== 0 ||
		root.status !== 0 ||
		!isAbsolute(prefix.stdout.trim()) ||
		!isAbsolute(root.stdout.trim())
	)
		throw new Error("无法读取 npm 全局安装目录，请检查 npm 配置。");
	return {
		root: root.stdout.trim(),
		bin:
			process.platform === "win32"
				? prefix.stdout.trim()
				: join(prefix.stdout.trim(), "bin"),
	};
}
function install(tool) {
	if (
		tool.minimumNode &&
		!versionReady(process.versions.node, tool.minimumNode)
	)
		throw new Error(
			`${tool.id} 需要 Node.js >= ${tool.minimumNode}，当前为 ${process.versions.node}。`,
		);
	const existing = onPath(tool.bin.name);
	if (ready(existing, tool)) return binding(existing, tool, "reused");
	const adjacent = join(dirname(process.execPath), "npm");
	const manager =
		preparedManager ??
		onPath("npm") ??
		(executable(adjacent)
			? adjacent
			: (() => {
					throw new Error("未找到 npm，请安装 Node.js 20+ 与 npm。");
				})());
	preparedManager = manager;
	const global = globalLocation(manager);
	const command = join(global.bin, tool.bin.name);
	if (ready(command, tool)) return binding(command, tool, "reused");
	console.error(`Superharness · npm 全局安装 ${tool.package}@${tool.version}…`);
	const installed = run(manager, [
		"install",
		"--global",
		`${tool.package}@${tool.version}`,
		`--registry=${tool.registry}`,
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
	]);
	if (installed.status !== 0)
		throw new Error(
			`npm 全局安装 ${tool.id} 失败（${installed.error?.code ?? installed.status}），请检查全局目录写权限及 registry 连接。`,
		);
	const meta = JSON.parse(
		readFileSync(join(global.root, tool.package, "package.json"), "utf8"),
	);
	if (
		meta.name !== tool.package ||
		!versionReady(meta.version, tool.version, tool.exact) ||
		!ready(command, tool)
	)
		throw new Error(`npm 安装后 ${tool.id} 不可用，请检查全局包和可执行入口。`);
	return binding(command, tool, "installed");
}

try {
	const args = process.argv.slice(2);
	if (args.includes("--help")) {
		console.log(
			"Usage: node scripts/install-cli-dependencies.mjs [chrome-devtools-mcp] [--json]\n复用已有 CLI；缺少时使用 npm install --global。省略名称时准备全部 CLI。",
		);
	} else {
		const names = args.filter((arg) => arg !== "--json");
		const selected = [
			...new Set(names.length ? names : catalog.map((tool) => tool.id)),
		].map((id) => {
			const tool = catalog.find((entry) => entry.id === id);
			if (!tool) throw new Error(`未知 CLI 依赖: ${id}`);
			return tool;
		});
		const results = selected.map(install);
		console.log(
			args.includes("--json")
				? JSON.stringify(results)
				: results
						.map(
							(tool) =>
								`${tool.id}: ${tool.status === "reused" ? "复用已有" : "全局安装完成"} (${tool.binDir})`,
						)
						.join("\n"),
		);
	}
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
