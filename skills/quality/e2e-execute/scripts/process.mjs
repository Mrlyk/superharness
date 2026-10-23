import { spawn } from "node:child_process";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Track the owned process group independently from the leader's exit.
export function runProcess(input) {
	return new Promise((resolve) => {
		const detached = input.detached ?? process.platform !== "win32";
		const child = spawn(input.command, input.args, {
			cwd: input.cwd,
			env: input.env,
			stdio: ["ignore", "pipe", "pipe"],
			detached,
		});
		const pgid = child.pid;
		let log = "";
		let stopping;
		let reason;
		const groupExists = () => {
			if (!pgid) return false;
			if (!detached) return child.exitCode === null && !child.signalCode;
			try {
				process.kill(-pgid, 0);
				return true;
			} catch (error) {
				return error.code !== "ESRCH";
			}
		};
		const signalGroup = (signal) => {
			if (!pgid) return;
			try {
				if (detached) process.kill(-pgid, signal);
				else child.kill(signal);
			} catch {
				/* The owned group already exited. */
			}
		};
		const drainGroup = async (signal) => {
			signalGroup(signal);
			const grace = Date.now() + 2000;
			while (groupExists() && Date.now() < grace) await pause(25);
			if (!groupExists()) return;
			signalGroup("SIGKILL");
			const reaping = Date.now() + 2000;
			while (groupExists() && Date.now() < reaping) await pause(25);
			if (groupExists()) reason += `；进程组 ${pgid} 尚未完全退出`;
		};
		const stop = (signal, message) => {
			if (stopping) return;
			reason = message;
			stopping = drainGroup(signal);
		};
		const interrupt = () => stop("SIGINT", "执行被 SIGINT 中断");
		const terminate = () => stop("SIGTERM", "执行被 SIGTERM 中断");
		process.on("SIGINT", interrupt);
		process.on("SIGTERM", terminate);
		input.signal?.addEventListener("abort", terminate, { once: true });
		if (input.signal?.aborted) terminate();
		const deadline = setTimeout(
			() => stop("SIGTERM", "执行进程超过总超时（含配置加载）"),
			input.timeoutMs,
		);
		const cleanup = () => {
			clearTimeout(deadline);
			process.off("SIGINT", interrupt);
			process.off("SIGTERM", terminate);
			input.signal?.removeEventListener("abort", terminate);
		};
		const collect = (data) => {
			const text = data.toString();
			log = (log + text).slice(-2000000);
			input.onOutput?.(text);
		};
		child.stdout.setEncoding("utf8").on("data", collect);
		child.stderr.setEncoding("utf8").on("data", collect);
		child.once("error", (error) => {
			cleanup();
			resolve({ code: null, error: error.message, log });
		});
		child.once("close", async (code, signal) => {
			await stopping;
			cleanup();
			resolve({
				code,
				error: reason || (signal ? `执行进程结束：${signal}` : null),
				log,
			});
		});
	});
}
