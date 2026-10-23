import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
	constants,
	accessSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareBrowserEnvironment } from "./browser-environment.mjs";
import { acquireInstallLock } from "./install-lock.mjs";
import { installationStep } from "./install-progress.mjs";
import { prepareNpm } from "./npm-bootstrap.mjs";
import { runProcess } from "./process.mjs";

const source = fileURLToPath(new URL("../toolchain/", import.meta.url));
const packageText = readFileSync(join(source, "package.json"), "utf8");
const lockText = readFileSync(join(source, "package-lock.json"), "utf8");
export const toolchainId = createHash("sha256")
	.update(`${JSON.stringify(JSON.parse(packageText), null, 2)}\n`)
	.update(`${JSON.stringify(JSON.parse(lockText), null, 2)}\n`)
	.digest("hex");
const packages = JSON.parse(packageText).dependencies;

export function inspectTools(workspace, options = {}) {
	process.env.PLAYWRIGHT_BROWSERS_PATH = join(workspace, ".browsers");
	const require = createRequire(join(workspace, "package.json"));
	for (const [name, version] of Object.entries(packages)) {
		const path = join(workspace, "node_modules", name, "package.json");
		if (
			!existsSync(path) ||
			JSON.parse(readFileSync(path, "utf8")).version !== version
		)
			throw new Error(`缺少固定依赖 ${name}@${version}`);
	}
	const testPackage = require.resolve("@playwright/test/package.json");
	const cliPackage = require.resolve("@playwright/cli/package.json");
	const cliRequire = createRequire(cliPackage);
	const browsers = [
		{
			tool: "test",
			executable: require("@playwright/test").chromium.executablePath(),
		},
		{
			tool: "cli",
			executable: cliRequire("playwright").chromium.executablePath(),
		},
	];
	if (!options.skipBrowser)
		for (const browser of browsers)
			accessSync(browser.executable, constants.X_OK);
	return {
		workspace,
		toolchainId,
		packages,
		browsers,
		testCli: join(dirname(testPackage), "cli.js"),
		cli: join(dirname(cliPackage), "playwright-cli.js"),
		cliBrowserInstaller: join(
			dirname(cliRequire.resolve("playwright/package.json")),
			"cli.js",
		),
	};
}

export async function provisionTools(workspace, options = {}) {
	mkdirSync(workspace, { recursive: true, mode: 0o700 });
	const release = await installationStep("检查安装目录", () =>
		acquireInstallLock(workspace),
	);
	try {
		const environment = options.skipBrowser
			? {}
			: await installationStep(
					"准备浏览器运行环境",
					() => prepareBrowserEnvironment(),
					{ isTTY: false },
				);
		try {
			const ready = JSON.parse(
				readFileSync(join(workspace, "ready.json"), "utf8"),
			);
			if (ready.toolchainId === toolchainId) {
				const cached = inspectTools(workspace);
				process.stderr.write(
					"Superharness · 复用已有 E2E 工具与 Chromium，无需重复安装\n",
				);
				return cached;
			}
		} catch {
			/* An incomplete installation is recoverable under the lock. */
		}
		for (const [name, content] of [
			["package.json", packageText],
			["package-lock.json", lockText],
		]) {
			const target = join(workspace, name);
			if (
				existsSync(target) &&
				JSON.stringify(JSON.parse(readFileSync(target, "utf8"))) !==
					JSON.stringify(JSON.parse(content))
			)
				throw new Error(`工具目录已有不同配置，已保留：${target}`);
			if (!existsSync(target)) writeFileSync(target, content, { mode: 0o600 });
		}
		const steps = options.skipBrowser ? 3 : 5;
		const npm = await installationStep(`[1/${steps}] 准备 npm`, (output) =>
			prepareNpm(workspace, output),
		);
		const env = {
			...process.env,
			PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ""}`,
			npm_config_cache: join(workspace, ".npm-cache"),
			PLAYWRIGHT_BROWSERS_PATH: join(workspace, ".browsers"),
			NO_UPDATE_NOTIFIER: "1",
		};
		if (
			process.allowedNodeEnvironmentFlags.has("--use-system-ca") &&
			!/--(?:no-)?use-system-ca\b/.test(env.NODE_OPTIONS || "")
		)
			env.NODE_OPTIONS = `${env.NODE_OPTIONS || ""} --use-system-ca`.trim();
		const run = async (args, onOutput) => {
			const result = await runProcess({
				command: process.execPath,
				args,
				cwd: workspace,
				env,
				timeoutMs: 300000,
				onOutput,
			});
			if (result.code !== 0 || result.error)
				throw new Error(
					`E2E 工具安装失败：${result.error || `退出码 ${result.code}`}，详情见上方输出`,
				);
		};
		await installationStep(
			`[2/${steps}] 安装 Playwright Test、CLI 与 axe`,
			(output) =>
				run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], output),
		);
		const require = createRequire(join(workspace, "package.json"));
		const testCli = join(
			dirname(require.resolve("@playwright/test/package.json")),
			"cli.js",
		);
		const cliRequire = createRequire(
			require.resolve("@playwright/cli/package.json"),
		);
		const cliInstaller = join(
			dirname(cliRequire.resolve("playwright/package.json")),
			"cli.js",
		);
		const installArgs = environment.nativeDependencies
			? ["install", "--with-deps", "--no-shell", "chromium"]
			: ["install", "--no-shell", "chromium"];
		if (!options.skipBrowser) {
			await installationStep("[3/5] 安装 Chromium（测试执行）", (output) =>
				run([testCli, ...installArgs], output),
			);
			await installationStep("[4/5] 安装 Chromium（操作录制）", (output) =>
				run([cliInstaller, ...installArgs], output),
			);
		}
		return await installationStep(
			`[${steps}/${steps}] 校验工具${options.skipBrowser ? "" : "与浏览器"}`,
			async (output) => {
				await run([testCli, "--version"], output);
				await run(
					[
						join(
							dirname(require.resolve("@playwright/cli/package.json")),
							"playwright-cli.js",
						),
						"--version",
					],
					output,
				);
				const ready = inspectTools(workspace, options);
				if (!options.skipBrowser)
					writeFileSync(
						join(workspace, "ready.json"),
						`${JSON.stringify(ready, null, 2)}\n`,
						{ mode: 0o600 },
					);
				return ready;
			},
		);
	} finally {
		release();
	}
}

async function main() {
	const [command, directory, ...args] = process.argv.slice(2);
	if (!directory) throw new Error("需要工具目录");
	const workspace = resolve(directory);
	if (command === "install" || command === "check") {
		const ready =
			command === "install"
				? await provisionTools(workspace)
				: inspectTools(workspace);
		process.stdout.write(`${JSON.stringify(ready)}\n`);
		return;
	}
	if (command !== "cli") throw new Error("使用 install、check 或 cli");
	const ready = inspectTools(workspace);
	// The dedicated cache supplies a Chromium even when system Chrome is absent.
	// User-supplied CDP/config/executable settings retain their upstream behavior.
	const env = {
		...process.env,
		PLAYWRIGHT_BROWSERS_PATH: join(workspace, ".browsers"),
		NO_UPDATE_NOTIFIER: "1",
	};
	if (
		!env.PLAYWRIGHT_MCP_EXECUTABLE_PATH &&
		!env.PLAYWRIGHT_MCP_CONFIG &&
		!args.some((arg) => arg.startsWith("--config"))
	)
		env.PLAYWRIGHT_MCP_EXECUTABLE_PATH = ready.browsers.find(
			(browser) => browser.tool === "cli",
		).executable;
	const child = spawn(process.execPath, [ready.cli, ...args], {
		stdio: "inherit",
		env,
	});
	const stop = (signal) => child.kill(signal);
	process.once("SIGINT", () => stop("SIGINT"));
	process.once("SIGTERM", () => stop("SIGTERM"));
	child.once("error", (error) => {
		process.stderr.write(`${error.message}\n`);
		process.exitCode = 2;
	});
	child.once("close", (code) => {
		process.exitCode = code ?? 2;
	});
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	try {
		await main();
	} catch (error) {
		process.stderr.write(
			`${error.message}\n运行 superharness skills add e2e-execute 重新准备工具。\n`,
		);
		process.exitCode = 2;
	}
}
