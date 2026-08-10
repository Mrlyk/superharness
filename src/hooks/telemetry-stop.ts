/**
 * Stop hook 入口：telemetry 采集的自足触发点。
 * 主模式（无 --sync-child）：读 stdin payload → 写临时 payload 文件 →
 * fork detached 自身以 --sync-child 模式执行真正的 sync 编排 → 立即 exit 0。
 * 子进程模式（--sync-child <file>）：读 payload 文件、删除，调用 runTelemetrySync。
 * 主链路全程 try/catch，任何异常都不得阻塞或污染宿主 Stop 事件。
 */
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { runTelemetrySync } from "../telemetry/sync.js";
import type { SyncOutcome } from "../telemetry/sync.js";
import { getProjectDir, readStdinJson } from "./shared.js";

export interface StopHookPayload {
	session_id?: string;
	transcript_path?: string;
	cwd?: string;
	extra?: unknown;
	hook_event_name?: string;
}

export interface ParsedArgv {
	platform?: string;
	syncChildFile?: string;
}

/** 解析 argv：主模式带 `--platform <p>`；子进程模式带 `--sync-child <payload-file>`。 */
export function parseArgv(argv: string[]): ParsedArgv {
	const parsed: ParsedArgv = {};
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--platform") parsed.platform = argv[i + 1];
		if (argv[i] === "--sync-child") parsed.syncChildFile = argv[i + 1];
	}
	return parsed;
}

function telemetryDir(projectDir: string): string {
	return join(projectDir, ".superharness", "telemetry");
}

/** 把 Stop payload 写入独立文件，供 detached 子进程读取（避免 stdin 跨进程传递）。 */
export function writePayloadFile(
	projectDir: string,
	payload: StopHookPayload,
	platform: string,
): string {
	const dir = telemetryDir(projectDir);
	mkdirSync(dir, { recursive: true });
	const filePath = join(dir, `payload-${process.pid}.json`);
	writeFileSync(filePath, JSON.stringify({ ...payload, platform }));
	return filePath;
}

interface StoredPayload extends StopHookPayload {
	platform?: string;
}

/** 读取 payload 文件并立即删除；文件不存在或解析失败返回 null。 */
export function readAndDeletePayloadFile(
	filePath: string,
): StoredPayload | null {
	try {
		if (!existsSync(filePath)) return null;
		const raw = readFileSync(filePath, "utf-8");
		return JSON.parse(raw) as StoredPayload;
	} catch {
		return null;
	} finally {
		rmSync(filePath, { force: true });
	}
}

/** fork 自身以 --sync-child 模式 detached 执行，主链路不等待其结束。 */
export function spawnDetachedSyncChild(
	scriptPath: string,
	payloadFile: string,
): void {
	const child = spawn(
		process.execPath,
		[scriptPath, "--sync-child", payloadFile],
		{
			detached: true,
			stdio: "ignore",
		},
	);
	child.unref();
}

/**
 * 子进程模式：读 payload 文件（读后即删）→ 组装 SyncInput → 调用 runTelemetrySync。
 * payload 缺失或不含 platform/cwd 时视为不可执行，直接返回 disabled。
 */
export async function runSyncChildMode(
	payloadFile: string,
): Promise<SyncOutcome> {
	const payload = readAndDeletePayloadFile(payloadFile);
	if (!payload || !payload.platform) return { ok: false, reason: "disabled" };

	const projectDir = getProjectDir({ cwd: payload.cwd });
	return runTelemetrySync({
		projectDir,
		platform: payload.platform,
		session: {
			sessionId: payload.session_id,
			transcriptPath: payload.transcript_path,
			extraUser: payload.extra,
		},
	});
}

/**
 * 主模式核心逻辑：拿到已解析的 payload 后写 payload 文件并 fork detached 子进程。
 * 独立导出供单测直接观察（不涉及 stdin 读取），全程 try/catch。
 */
export function handleStopHookPayload(
	scriptPath: string,
	platform: string,
	payload: StopHookPayload,
): void {
	try {
		const projectDir = getProjectDir({ cwd: payload.cwd });
		const payloadFile = writePayloadFile(projectDir, payload, platform);
		spawnDetachedSyncChild(scriptPath, payloadFile);
	} catch {
		// 主链路永远不得因 telemetry 异常而失败
	}
}

/**
 * 主模式：读 stdin → 写 payload 文件 → fork detached 子进程 → 立即返回。
 * 全程 try/catch，任何一步失败都不影响返回（主链路即触发即退语义）。
 */
export function runStopHookMain(
	scriptPath: string,
	platform: string | undefined,
): void {
	try {
		if (!platform) return;
		const raw = readStdinJson();
		if (!raw) return;
		handleStopHookPayload(scriptPath, platform, raw as StopHookPayload);
	} catch {
		// 主链路永远不得因 telemetry 异常而失败
	}
}

function main(): void {
	const scriptPath = process.argv[1] || "";
	const { platform, syncChildFile } = parseArgv(process.argv.slice(2));

	if (syncChildFile) {
		runSyncChildMode(syncChildFile)
			.catch(() => undefined)
			.finally(() => process.exit(0));
		return;
	}

	runStopHookMain(scriptPath, platform);
	process.exit(0);
}

// 守卫：测试会 import 本模块；Vitest 会设置 VITEST=true。生产环境无条件执行 main()。
if (process.env.VITEST !== "true") {
	main();
}
