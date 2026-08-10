/**
- Create Time: 2026/7/21 12:26
- Description:
  - 通过受控子进程调用本地 reviewer，并通过 stdin 传递审查提示词。
  - 隔离 stdout/stderr，处理调用超时和进程组回收。
  *
  - 输出格式：返回包含退出状态、输出、耗时和错误信息的 ReviewProcessResult。
*/
import {
	type ChildProcessWithoutNullStreams,
	type SpawnOptionsWithoutStdio,
	spawn,
} from "node:child_process";
import type {
	ReviewProcessResult,
	ReviewProviderInvocationRequest,
} from "./types.js";

export interface ReviewProviderInvocationDependencies {
	spawn: (
		command: string,
		args: readonly string[],
		options: SpawnOptionsWithoutStdio,
	) => ChildProcessWithoutNullStreams;
	now: () => number;
}

const defaultDependencies: ReviewProviderInvocationDependencies = {
	spawn: (command, args, options) => spawn(command, args, options),
	now: Date.now,
};

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function killProcessGroup(child: ChildProcessWithoutNullStreams): void {
	if (!child.pid) return;
	if (process.platform !== "win32") {
		try {
			process.kill(-child.pid, "SIGKILL");
			return;
		} catch {
			// 进程组可能尚未建立，回退到单进程回收。
		}
	}
	child.kill("SIGKILL");
}

export function invokeReviewProvider(
	request: ReviewProviderInvocationRequest,
	dependencies: ReviewProviderInvocationDependencies = defaultDependencies,
): Promise<ReviewProcessResult> {
	const startedAt = dependencies.now();

	return new Promise((resolve) => {
		let child: ChildProcessWithoutNullStreams;
		try {
			child = dependencies.spawn(request.command, request.args, {
				cwd: request.cwd,
				env: request.env ?? process.env,
				detached: process.platform !== "win32",
				shell: false,
				windowsHide: true,
			});
		} catch (error) {
			resolve({
				stdout: "",
				stderr: "",
				exitCode: null,
				signal: null,
				timedOut: false,
				durationMs: dependencies.now() - startedAt,
				spawnError: errorMessage(error),
			});
			return;
		}

		let stdout = "";
		let stderr = "";
		let spawnError: string | undefined;
		let timedOut = false;
		const timeout = setTimeout(
			() => {
				timedOut = true;
				killProcessGroup(child);
			},
			Math.max(0, request.timeoutMs),
		);
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.on("data", (chunk: string) => {
			stderr += chunk;
		});
		child.on("error", (error) => {
			spawnError = errorMessage(error);
		});
		child.stdin.on("error", () => undefined);
		child.stdin.end(request.input);
		child.on("close", (exitCode, signal) => {
			clearTimeout(timeout);
			resolve({
				stdout,
				stderr,
				exitCode,
				signal,
				timedOut,
				durationMs: dependencies.now() - startedAt,
				...(spawnError ? { spawnError } : {}),
			});
		});
	});
}
