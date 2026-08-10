import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { log, logWarn } from "../utils/log.js";

export interface QaServiceResult {
	total: number;
	passed: number;
	failed: number;
	issues: unknown[];
}

export interface ServiceResult {
	name: string;
	type: string;
	status: "done" | "signal" | "error";
	result?: QaServiceResult;
	output_file?: string;
	signal?: {
		action: "invoke-skill";
		skill: string;
		params: Record<string, string>;
	};
	error?: string;
}

export function e2eVerifyStdio(jsonMode: boolean): "pipe" | "inherit" {
	return jsonMode ? "pipe" : "inherit";
}

function outputText(value: unknown): string {
	if (typeof value === "string") return value.trim();
	if (Buffer.isBuffer(value)) return value.toString("utf-8").trim();
	return "";
}

export function describeE2eVerifyError(
	error: unknown,
	jsonMode: boolean,
): string {
	if (!jsonMode) return "e2e verify 进程异常退出（详见上方终端输出）";
	const output = error as { stderr?: unknown; stdout?: unknown };
	const diagnostic =
		outputText(output.stderr) ||
		outputText(output.stdout) ||
		(error instanceof Error ? error.message : "");
	return diagnostic
		? `e2e verify 进程异常退出：${diagnostic.slice(-4000)}`
		: "e2e verify 进程异常退出（未捕获诊断输出）";
}

function issueFiles(evalsDir: string): Map<string, string> {
	const files = new Map<string, string>();
	if (!existsSync(evalsDir)) return files;
	for (const run of readdirSync(evalsDir).filter((entry) =>
		entry.startsWith("run_"),
	)) {
		const file = join(evalsDir, run, "qa-issues.json");
		if (existsSync(file))
			files.set(
				file,
				`${statSync(file).mtimeMs}:${readFileSync(file, "utf-8")}`,
			);
	}
	return files;
}

export function runBuiltinE2e(
	taskDir: string,
	jsonMode: boolean,
	execute: typeof execSync = execSync,
): ServiceResult | null {
	if (!existsSync(join(taskDir, "e2e-cases.yaml"))) return null;
	log("检测到 e2e-cases.yaml，执行 E2E 验证...");
	if (!process.stdout.isTTY)
		logWarn(
			"stdout 不是 TTY，输出将被缓冲。请在 exec_command 中设置 tty: true 以获得实时输出。",
		);
	const evalsDir = join(taskDir, "evals");
	const before = issueFiles(evalsDir);
	let verifyError: string | null = null;
	try {
		execute(`superharness e2e verify --task "${taskDir}"`, {
			stdio: e2eVerifyStdio(jsonMode),
			timeout: 600000,
		});
	} catch (error) {
		verifyError = describeE2eVerifyError(error, jsonMode);
	}
	const fresh = [...issueFiles(evalsDir)].find(
		([file, marker]) => before.get(file) !== marker,
	)?.[0];
	if (!fresh)
		return {
			name: "e2e-verify",
			type: "builtin",
			status: "error",
			error: verifyError ?? "本次 E2E 未写入结果",
		};
	try {
		const parsed = JSON.parse(readFileSync(fresh, "utf-8")) as {
			run?: {
				projects?: Array<{
					summary?: { total: number; passed: number; failed: number };
				}>;
			};
			issues?: unknown[];
		};
		const summary = parsed.run?.projects?.[0]?.summary ?? {
			total: 0,
			passed: 0,
			failed: 0,
		};
		return {
			name: "e2e-verify",
			type: "builtin",
			status: "done",
			result: { ...summary, issues: parsed.issues ?? [] },
			output_file: fresh,
		};
	} catch {
		return {
			name: "e2e-verify",
			type: "builtin",
			status: "error",
			error: "qa-issues.json 解析失败",
		};
	}
}
