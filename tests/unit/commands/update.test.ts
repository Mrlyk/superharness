import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type UpdateDependencies,
	type UpdateProcessResult,
	runUpdate,
} from "../../../src/commands/update.js";

const INSTALL_ARGS = ["install", "superharness@latest", "-g"];
const ROOT_ARGS = ["root", "-g"];

function successfulResult(stdout = ""): UpdateProcessResult {
	return { status: 0, stdout, stderr: "" };
}

function snapshotTree(directory: string): Record<string, string> {
	const snapshot: Record<string, string> = {};
	function visit(path: string, relativePath: string): void {
		for (const entry of readdirSync(path).sort()) {
			const entryPath = join(path, entry);
			const entryRelativePath = join(relativePath, entry);
			if (statSync(entryPath).isDirectory())
				visit(entryPath, entryRelativePath);
			else snapshot[entryRelativePath] = readFileSync(entryPath, "base64");
		}
	}
	visit(directory, "");
	return snapshot;
}

describe("runUpdate", () => {
	let tempDir: string;
	let logSpy: ReturnType<typeof vi.spyOn>;

	function createInstalledPackage(version = "2.2.0"): string {
		const root = join(tempDir, "global");
		const packageDir = join(root, "superharness");
		mkdirSync(join(packageDir, "dist", "internal"), { recursive: true });
		writeFileSync(
			join(packageDir, "package.json"),
			JSON.stringify({ name: "superharness", version }),
		);
		writeFileSync(
			join(packageDir, "dist", "internal", "update-project.js"),
			"",
		);
		return root;
	}

	function createCurrentPackage(version = "2.2.0"): string {
		const packageRoot = join(tempDir, "current-package");
		mkdirSync(join(packageRoot, "dist", "internal"), { recursive: true });
		writeFileSync(
			join(packageRoot, "package.json"),
			JSON.stringify({ name: "superharness", version }),
		);
		writeFileSync(
			join(packageRoot, "dist", "internal", "update-project.js"),
			"",
		);
		return packageRoot;
	}

	function createGlobalLink(currentPackageRoot: string): {
		globalRoot: string;
		installedRoot: string;
	} {
		const globalRoot = join(tempDir, "global");
		const installedRoot = join(globalRoot, "superharness");
		mkdirSync(globalRoot, { recursive: true });
		symlinkSync(currentPackageRoot, installedRoot, "dir");
		return { globalRoot, installedRoot };
	}

	function dependencies(globalRoot: string): UpdateDependencies {
		return {
			execute: vi.fn((command: string, args: readonly string[]) => {
				if (command !== "npm")
					throw new Error(`unexpected command: ${command}`);
				if (args.join(" ") === INSTALL_ARGS.join(" "))
					return successfulResult();
				if (args.join(" ") === ROOT_ARGS.join(" "))
					return successfulResult(`${globalRoot}\n`);
				throw new Error(`unexpected arguments: ${args.join(" ")}`);
			}),
			importModule: vi.fn(),
			cwd: () => tempDir,
			currentPackageRoot: () => process.cwd(),
		};
	}

	beforeEach(() => {
		tempDir = mkdtempSync(join(tmpdir(), "sh-update-command-"));
		logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
	});

	afterEach(() => {
		rmSync(tempDir, { recursive: true, force: true });
		logSpy.mockRestore();
	});

	it("runs exact npm commands before checking the project marker", async () => {
		const globalRoot = createInstalledPackage();
		const calls: string[] = [];
		const deps = dependencies(globalRoot);
		deps.execute = vi.fn((command, args) => {
			calls.push(`${command} ${args.join(" ")}`);
			return args[0] === "root"
				? successfulResult(`${globalRoot}\n`)
				: successfulResult();
		});
		deps.cwd = () => {
			calls.push("marker");
			return tempDir;
		};

		expect(
			await runUpdate({ force: true, yes: true, platforms: "codex" }, deps),
		).toBe(0);
		expect(calls).toEqual([
			"npm root -g",
			"npm install superharness@latest -g",
			"marker",
		]);
	});

	it("uses the current globally linked package without installing from the registry", async () => {
		const currentPackageRoot = createCurrentPackage();
		const { globalRoot, installedRoot } = createGlobalLink(currentPackageRoot);
		mkdirSync(join(tempDir, ".superharness"));

		const execute = vi.fn((command: string, args: readonly string[]) => {
			expect(command).toBe("npm");
			expect(args).toEqual(ROOT_ARGS);
			return successfulResult(`${globalRoot}\n`);
		});
		const updater = vi.fn().mockResolvedValue(undefined);
		const dependencies: UpdateDependencies = {
			execute,
			importModule: vi.fn().mockResolvedValue({
				PROJECT_UPDATE_API_VERSION: 1,
				runProjectUpdate: updater,
			}),
			cwd: () => tempDir,
			currentPackageRoot: () => currentPackageRoot,
		};
		const options = { force: true, yes: true, platforms: "codex" };

		expect(await runUpdate(options, dependencies)).toBe(0);
		expect(execute).toHaveBeenCalledTimes(1);
		expect(lstatSync(installedRoot).isSymbolicLink()).toBe(true);
		expect(realpathSync(installedRoot)).toBe(realpathSync(currentPackageRoot));
		expect(dependencies.importModule).toHaveBeenCalledWith(
			`file://${join(installedRoot, "dist", "internal", "update-project.js")}`,
		);
		expect(updater).toHaveBeenCalledWith(options);
		expect(logSpy).toHaveBeenCalledWith(
			expect.stringContaining("当前已开启本地调试模式"),
		);
	});

	it("keeps the current global link outside an initialized project", async () => {
		const currentPackageRoot = createCurrentPackage();
		const { globalRoot, installedRoot } = createGlobalLink(currentPackageRoot);
		const dependencies: UpdateDependencies = {
			execute: vi.fn(() => successfulResult(`${globalRoot}\n`)),
			importModule: vi.fn(),
			cwd: () => tempDir,
			currentPackageRoot: () => currentPackageRoot,
		};

		expect(await runUpdate({ force: false, yes: false }, dependencies)).toBe(0);
		expect(dependencies.execute).toHaveBeenCalledWith("npm", ROOT_ARGS);
		expect(dependencies.execute).toHaveBeenCalledTimes(1);
		expect(dependencies.importModule).not.toHaveBeenCalled();
		expect(lstatSync(installedRoot).isSymbolicLink()).toBe(true);
		expect(logSpy).toHaveBeenCalledWith(
			expect.stringContaining("当前已开启本地调试模式"),
		);
	});

	it("does not treat a link to another package as local debug mode", async () => {
		const currentPackageRoot = createCurrentPackage();
		const otherPackageRoot = join(tempDir, "other-package");
		mkdirSync(join(otherPackageRoot, "dist", "internal"), { recursive: true });
		writeFileSync(
			join(otherPackageRoot, "package.json"),
			JSON.stringify({ name: "superharness", version: "2.2.0" }),
		);
		writeFileSync(
			join(otherPackageRoot, "dist", "internal", "update-project.js"),
			"",
		);
		const { globalRoot } = createGlobalLink(otherPackageRoot);
		const deps = dependencies(globalRoot);
		deps.currentPackageRoot = () => currentPackageRoot;
		const calls: string[] = [];
		deps.execute = vi.fn((command, args) => {
			calls.push(`${command} ${args.join(" ")}`);
			return successfulResult(`${globalRoot}\n`);
		});

		expect(await runUpdate({ force: false, yes: false }, deps)).toBe(0);
		expect(calls).toEqual([
			"npm root -g",
			"npm install superharness@latest -g",
		]);
		expect(logSpy).not.toHaveBeenCalledWith(
			expect.stringContaining("当前已开启本地调试模式"),
		);
	});

	it.each([
		["entry", "无法验证已安装 CLI"],
		["api", "最新版项目更新入口协议不兼容"],
	])(
		"keeps a linked package without registry fallback when its %s is invalid",
		async (stage, expectedDiagnostic) => {
			const currentPackageRoot = createCurrentPackage();
			const { globalRoot } = createGlobalLink(currentPackageRoot);
			mkdirSync(join(tempDir, ".superharness"));
			if (stage === "entry")
				rmSync(
					join(currentPackageRoot, "dist", "internal", "update-project.js"),
				);
			const dependencies: UpdateDependencies = {
				execute: vi.fn(() => successfulResult(`${globalRoot}\n`)),
				importModule: vi
					.fn()
					.mockResolvedValue({ PROJECT_UPDATE_API_VERSION: 2 }),
				cwd: () => tempDir,
				currentPackageRoot: () => currentPackageRoot,
			};

			expect(await runUpdate({ force: false, yes: false }, dependencies)).toBe(
				1,
			);
			expect(dependencies.execute).toHaveBeenCalledWith("npm", ROOT_ARGS);
			expect(dependencies.execute).toHaveBeenCalledTimes(1);
			expect(logSpy).toHaveBeenCalledWith(
				expect.stringContaining(expectedDiagnostic),
			);
		},
	);

	it("silently skips project refresh when cwd is uninitialized", async () => {
		const deps = dependencies(createInstalledPackage());

		expect(
			await runUpdate({ force: false, yes: false, platforms: "bogus" }, deps),
		).toBe(0);
		expect(deps.importModule).not.toHaveBeenCalled();
		expect(existsSync(join(tempDir, ".superharness"))).toBe(false);
		const messages = logSpy.mock.calls.map(([message]) => String(message));
		expect(messages.some((message) => message.includes("未检测到"))).toBe(
			false,
		);
	});

	it("loads the installed project updater from its absolute entry in the current process", async () => {
		const globalRoot = createInstalledPackage();
		mkdirSync(join(tempDir, ".superharness"));
		const deps = dependencies(globalRoot);
		const updater = vi.fn().mockResolvedValue(undefined);
		deps.importModule = vi.fn().mockResolvedValue({
			PROJECT_UPDATE_API_VERSION: 1,
			runProjectUpdate: updater,
		});
		const options = { force: true, yes: true, platforms: "codex" };

		expect(await runUpdate(options, deps)).toBe(0);
		expect(deps.importModule).toHaveBeenCalledWith(
			`file://${join(
				globalRoot,
				"superharness",
				"dist",
				"internal",
				"update-project.js",
			)}`,
		);
		expect(updater).toHaveBeenCalledWith(options);
		expect(deps.execute).toHaveBeenCalledTimes(2);
	});

	it.each([
		["2.3.0", "CLI 已升级: 2.2.0 → 2.3.0"],
		["2.2.0", "CLI 已是最新版本 (2.2.0)"],
	])(
		"reports installed version %s without leaking successful npm output",
		async (version, expectedMessage) => {
			const deps = dependencies(createInstalledPackage(version));
			const currentPackageRoot = createCurrentPackage();
			deps.currentPackageRoot = () => currentPackageRoot;
			deps.execute = vi.fn((_command, args) =>
				args[0] === "root"
					? {
							status: 0,
							stdout: `${join(tempDir, "global")}\n`,
							stderr: "root-error-noise",
						}
					: {
							status: 0,
							stdout: "install-noise",
							stderr: "install-error-noise",
						},
			);

			await runUpdate({ force: false, yes: false }, deps);

			const output = logSpy.mock.calls.map(([message]) => String(message));
			expect(output.some((message) => message.includes(expectedMessage))).toBe(
				true,
			);
			expect(output.join("\n")).not.toContain("install-noise");
			expect(output.join("\n")).not.toContain("root-error-noise");
			for (const message of output.filter(Boolean))
				expect(message).toContain("[superharness]");
		},
	);

	it("appends a cli:update pending telemetry event when the project update succeeds", async () => {
		const globalRoot = createInstalledPackage("2.3.0");
		mkdirSync(join(tempDir, ".superharness"));
		const deps = dependencies(globalRoot);
		deps.importModule = vi.fn().mockResolvedValue({
			PROJECT_UPDATE_API_VERSION: 1,
			runProjectUpdate: vi.fn().mockResolvedValue(undefined),
		});

		expect(await runUpdate({ force: false, yes: false }, deps)).toBe(0);

		const pendingPath = join(
			tempDir,
			".superharness",
			"telemetry",
			"pending-events.jsonl",
		);
		const lines = readFileSync(pendingPath, "utf-8").trim().split("\n");
		const event = JSON.parse(lines[lines.length - 1]);
		expect(event.event).toBe("cli:update");
		expect(event.detail).toContain("version=2.3.0");
		expect(event.detail).toContain("outcome=success");
	});

	it("appends a cli:update pending telemetry event when the project update throws", async () => {
		const globalRoot = createInstalledPackage("2.3.0");
		mkdirSync(join(tempDir, ".superharness"));
		const deps = dependencies(globalRoot);
		deps.importModule = vi.fn().mockResolvedValue({
			PROJECT_UPDATE_API_VERSION: 1,
			runProjectUpdate: vi.fn().mockRejectedValue(new Error("boom")),
		});

		expect(await runUpdate({ force: false, yes: false }, deps)).toBe(1);

		const pendingPath = join(
			tempDir,
			".superharness",
			"telemetry",
			"pending-events.jsonl",
		);
		const lines = readFileSync(pendingPath, "utf-8").trim().split("\n");
		const event = JSON.parse(lines[lines.length - 1]);
		expect(event.event).toBe("cli:update");
		expect(event.detail).toContain("outcome=failure");
	});

	it.each([
		[
			"install",
			["CLI 自升级失败", "install stderr line one", "install stderr line two"],
		],
		["root", ["无法解析 npm 全局包目录", "root stderr"]],
		["manifest", ["无法验证已安装 CLI", "无效的 superharness package.json"]],
		["entry", ["无法验证已安装 CLI", "缺少项目更新入口"]],
		["import", ["无法加载最新版项目更新入口", "import failed"]],
		["api", ["最新版项目更新入口协议不兼容"]],
	])(
		"returns an error without refreshing the project when %s validation fails",
		async (stage, expectedDiagnostics) => {
			const globalRoot = createInstalledPackage();
			const projectMarker = join(tempDir, ".superharness");
			mkdirSync(projectMarker);
			const snapshotPath = join(projectMarker, "snapshot.txt");
			writeFileSync(snapshotPath, "before-upgrade");
			writeFileSync(join(projectMarker, "config.yaml"), "project: preserved\n");
			mkdirSync(join(projectMarker, "spec"));
			writeFileSync(join(projectMarker, "spec", "MY_SPEC.md"), "# preserve");
			const beforeProject = snapshotTree(projectMarker);
			const deps = dependencies(globalRoot);
			const updater = vi.fn().mockResolvedValue(undefined);
			deps.importModule = vi.fn().mockResolvedValue({
				PROJECT_UPDATE_API_VERSION: 1,
				runProjectUpdate: updater,
			});

			if (stage === "install") {
				deps.execute = vi.fn((_command, args) =>
					args[0] === "root"
						? successfulResult(`${globalRoot}\n`)
						: {
								status: 1,
								stdout: "install stdout",
								stderr: "install stderr line one\ninstall stderr line two",
							},
				);
			}
			if (stage === "root") {
				deps.execute = vi.fn((_command, args) =>
					args[0] === "root"
						? { status: 1, stdout: "", stderr: "root stderr" }
						: successfulResult(),
				);
			}
			if (stage === "manifest")
				writeFileSync(
					join(globalRoot, "superharness", "package.json"),
					JSON.stringify({ name: "wrong-package", version: "2.2.0" }),
				);
			if (stage === "entry")
				rmSync(
					join(
						globalRoot,
						"superharness",
						"dist",
						"internal",
						"update-project.js",
					),
				);
			if (stage === "import")
				deps.importModule = vi
					.fn()
					.mockRejectedValue(new Error("import failed"));
			if (stage === "api")
				deps.importModule = vi
					.fn()
					.mockResolvedValue({ PROJECT_UPDATE_API_VERSION: 2 });

			expect(await runUpdate({ force: false, yes: false }, deps)).toBe(1);
			expect(updater).not.toHaveBeenCalled();
			expect(snapshotTree(projectMarker)).toEqual(beforeProject);
			const output = logSpy.mock.calls.map(([message]) => String(message));
			for (const diagnostic of expectedDiagnostics)
				expect(output.join("\n")).toContain(diagnostic);
			for (const message of output)
				expect(String(message)).toContain("[superharness]");
		},
	);
});
