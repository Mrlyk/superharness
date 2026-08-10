import { execFileSync, execSync, spawn } from "node:child_process";
import {
	existsSync,
	openSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { Command } from "commander";
import { parse as parseYaml } from "yaml";
import { log, logError, logSuccess, logWarn } from "../utils/log.js";

import { runE2eVerify } from "./e2e-verify-runner.js";

// ── Types ──

export interface E2eStep {
	[action: string]: unknown;
}

export interface E2eAssertion {
	[assertion: string]: unknown;
}

export interface E2eMockRoute {
	url: string;
	method: string;
	response: { status: number; body: unknown } | "pending";
}

export interface E2eCase {
	case_id: string;
	goal: string;
	mock: E2eMockRoute[];
	steps: E2eStep[];
	expect: E2eAssertion[];
}

interface E2eMeta {
	startup_cmd: string;
	base_url: string;
	needs_auth: boolean;
}

export interface E2eParsed {
	meta: E2eMeta;
	cases: E2eCase[];
	profile: string;
}

// ── Config Types ──

interface E2eConfigAuth {
	needs_auth: boolean;
	state_file: string;
	login_url: string;
	login_hint: string;
	expire_signals: unknown[];
}

interface E2eConfigApp {
	startup_cmd: string;
	base_url: string;
	routing_mode: "hash" | "history" | "";
	startup_timeout_s: number;
	env: Record<string, string>;
	pre_start: string[];
}

interface E2eConfigBrowser {
	headless: boolean;
	viewport: { width: number; height: number };
	device: string | null;
	color_scheme: string | null;
}

export interface E2eConfig {
	schema_version: string;
	app: E2eConfigApp;
	auth: E2eConfigAuth;
	browser: E2eConfigBrowser;
	mock: { service: string | null; static_routes: unknown[] };
	profiles: Record<string, Record<string, unknown>>;
}

interface ValidationError {
	type: "meta" | "case";
	message: string;
}

const VALID_ACTIONS = new Set([
	"open",
	"click",
	"fill",
	"select",
	"press",
	"hover",
	"wait",
]);

const VALID_ASSERTIONS = new Set([
	"url_matches",
	"visible",
	"not_visible",
	"text_present",
	"no_fatal_console_error",
]);

// ── Parsing ──

function parseMockRoutes(raw: unknown): E2eMockRoute[] {
	if (!Array.isArray(raw)) return [];
	return raw.map((r: Record<string, unknown>) => {
		const response =
			r.response === "pending"
				? ("pending" as const)
				: {
						status:
							Number((r.response as Record<string, unknown>)?.status) || 200,
						body: (r.response as Record<string, unknown>)?.body ?? null,
					};
		return {
			url: String(r.url || ""),
			method: String(r.method || "GET").toUpperCase(),
			response,
		};
	});
}

export function parseE2eCases(content: string): E2eParsed {
	const raw = parseYaml(content) as Record<string, unknown>;

	const rawMeta = (raw.meta || {}) as Record<string, unknown>;
	const meta: E2eMeta = {
		startup_cmd: String(rawMeta.startup_cmd || ""),
		base_url: String(rawMeta.base_url || ""),
		needs_auth: Boolean(rawMeta.needs_auth),
	};

	const profile = String(raw.profile || "");

	const rawCases = (raw.cases || []) as Record<string, unknown>[];
	const cases: E2eCase[] = rawCases.map((rc) => ({
		case_id: String(rc.case_id || ""),
		goal: String(rc.goal || ""),
		mock: parseMockRoutes(rc.mock),
		steps: (Array.isArray(rc.steps) ? rc.steps : []) as E2eStep[],
		expect: (Array.isArray(rc.expect) ? rc.expect : []) as E2eAssertion[],
	}));

	return { meta, cases, profile };
}

// ── Validation ──

export function getStepAction(step: E2eStep): string | null {
	for (const key of Object.keys(step)) {
		if (VALID_ACTIONS.has(key)) return key;
	}
	return null;
}

export function getAssertionType(assertion: E2eAssertion): string | null {
	for (const key of Object.keys(assertion)) {
		if (VALID_ASSERTIONS.has(key)) return key;
	}
	return null;
}

export function validateE2eCases(parsed: E2eParsed): ValidationError[] {
	const errors: ValidationError[] = [];

	const hasMeta = parsed.meta.startup_cmd || parsed.meta.base_url;
	if (hasMeta) {
		if (!parsed.meta.startup_cmd) {
			errors.push({ type: "meta", message: "缺少必填字段: startup_cmd" });
		}
		if (!parsed.meta.base_url) {
			errors.push({ type: "meta", message: "缺少必填字段: base_url" });
		}
	}
	if (parsed.cases.length === 0) {
		errors.push({ type: "case", message: "未发现任何 Case" });
	}

	const caseIds = new Set<string>();
	for (const c of parsed.cases) {
		if (!c.case_id) {
			errors.push({ type: "case", message: "Case 缺少 case_id" });
		} else if (caseIds.has(c.case_id)) {
			errors.push({
				type: "case",
				message: `case_id 重复: "${c.case_id}"`,
			});
		} else {
			caseIds.add(c.case_id);
		}

		if (!c.goal) {
			errors.push({
				type: "case",
				message: `Case "${c.case_id}" 缺少 goal`,
			});
		}

		if (c.steps.length === 0) {
			errors.push({
				type: "case",
				message: `Case "${c.case_id}" 没有 steps`,
			});
		}
		for (let i = 0; i < c.steps.length; i++) {
			const action = getStepAction(c.steps[i]);
			if (!action) {
				const keys = Object.keys(c.steps[i]).join(", ");
				errors.push({
					type: "case",
					message: `Case "${c.case_id}" step[${i}] 使用了无效动作: ${keys}`,
				});
			}
		}

		for (let i = 0; i < c.mock.length; i++) {
			const m = c.mock[i];
			if (!m.url) {
				errors.push({
					type: "case",
					message: `Case "${c.case_id}" mock[${i}] 缺少 url`,
				});
			}
			// mtop API mock body 必须包含 ret 字段，否则 mtop SDK 会误判为失败
			if (m.url.includes("mtop.") && m.response !== "pending") {
				const body = m.response.body;
				if (
					body &&
					typeof body === "object" &&
					!("ret" in (body as Record<string, unknown>))
				) {
					errors.push({
						type: "case",
						message: `Case "${c.case_id}" mock[${i}] 是 mtop API 但 body 缺少 ret 字段。mtop 响应格式: { ret: ["SUCCESS::调用成功"], data: {...} }。当前 body 将被 runner 自动包装，但建议直接生成正确格式`,
					});
				}
			}
		}

		if (!c.expect || c.expect.length === 0) {
			errors.push({
				type: "case",
				message: `Case "${c.case_id}" 没有 expect 断言`,
			});
		} else {
			for (let i = 0; i < c.expect.length; i++) {
				const assertionType = getAssertionType(c.expect[i]);
				if (!assertionType) {
					const keys = Object.keys(c.expect[i]).join(", ");
					errors.push({
						type: "case",
						message: `Case "${c.case_id}" expect[${i}] 使用了无效断言: ${keys}`,
					});
				}
			}
		}
	}

	return errors;
}

// ── Config Parsing ──

export function parseE2eConfig(content: string): E2eConfig {
	const raw = parseYaml(content) as Record<string, unknown>;

	const rawApp = (raw.app || {}) as Record<string, unknown>;
	const rawAuth = (raw.auth || {}) as Record<string, unknown>;
	const rawBrowser = (raw.browser || {}) as Record<string, unknown>;
	const rawViewport = (rawBrowser.viewport || {}) as Record<string, unknown>;

	return {
		schema_version: String(raw.schema_version || "e2e-config/v1"),
		app: {
			startup_cmd: String(rawApp.startup_cmd || ""),
			base_url: String(rawApp.base_url || ""),
			routing_mode: (rawApp.routing_mode === "hash"
				? "hash"
				: rawApp.routing_mode === "history"
					? "history"
					: "") as "hash" | "history" | "",
			startup_timeout_s: Number(rawApp.startup_timeout_s) || 30,
			env: (rawApp.env || {}) as Record<string, string>,
			pre_start: Array.isArray(rawApp.pre_start) ? rawApp.pre_start : [],
		},
		auth: {
			needs_auth: Boolean(rawAuth.needs_auth),
			state_file: String(rawAuth.state_file || ".superharness/e2e-auth.json"),
			login_url: String(rawAuth.login_url || ""),
			login_hint: String(rawAuth.login_hint || ""),
			expire_signals: Array.isArray(rawAuth.expire_signals)
				? rawAuth.expire_signals
				: [],
		},
		browser: {
			headless: Boolean(rawBrowser.headless),
			viewport: {
				width: Number(rawViewport.width) || 1920,
				height: Number(rawViewport.height) || 1080,
			},
			device: (rawBrowser.device as string) || null,
			color_scheme: (rawBrowser.color_scheme as string) || null,
		},
		mock: {
			service:
				((raw.mock as Record<string, unknown>)?.service as string) || null,
			static_routes: Array.isArray(
				(raw.mock as Record<string, unknown>)?.static_routes,
			)
				? ((raw.mock as Record<string, unknown>).static_routes as unknown[])
				: [],
		},
		profiles: (raw.profiles || {}) as Record<string, Record<string, unknown>>,
	};
}

export function validateE2eConfig(config: E2eConfig): string[] {
	const errors: string[] = [];
	if (!config.app.startup_cmd) errors.push("缺少 app.startup_cmd");
	if (!config.app.base_url) errors.push("缺少 app.base_url");
	if (config.auth.needs_auth && !config.auth.state_file) {
		errors.push("需要登录但缺少 auth.state_file");
	}
	return errors;
}

// ── Helpers ──

function waitForUrl(url: string, timeoutSec: number): Promise<boolean> {
	const start = Date.now();
	return new Promise((resolve) => {
		const check = () => {
			if (Date.now() - start > timeoutSec * 1000) {
				resolve(false);
				return;
			}
			fetch(url)
				.then((res) => {
					if (res.ok || res.status < 500) resolve(true);
					else setTimeout(check, 500);
				})
				.catch(() => setTimeout(check, 500));
		};
		check();
	});
}

export function isAgentBrowserAvailable(): boolean {
	try {
		execSync("agent-browser --version", { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

function validateReport(data: unknown): string[] {
	const errors: string[] = [];
	if (!data || typeof data !== "object") {
		errors.push("输入不是有效的 JSON 对象");
		return errors;
	}
	const report = data as Record<string, unknown>;
	if (!report.summary || typeof report.summary !== "object") {
		errors.push("缺少 summary 字段");
	} else {
		const summary = report.summary as Record<string, unknown>;
		for (const field of ["total", "passed", "failed"]) {
			if (typeof summary[field] !== "number") {
				errors.push(`summary.${field} 必须是数字`);
			}
		}
	}
	if (!Array.isArray(report.cases)) {
		errors.push("缺少 cases 数组");
	}
	return errors;
}

// ── Subcommands ──

const parseCommand = new Command("parse")
	.description("解析 e2e-cases.yaml 为结构化 JSON")
	.argument("<file>", "e2e-cases.yaml 文件路径")
	.action((file: string) => {
		if (!existsSync(file)) {
			logError(`文件不存在: ${file}`);
			process.exit(1);
		}
		const content = readFileSync(file, "utf-8");
		const result = parseE2eCases(content);
		process.stdout.write(JSON.stringify(result, null, 2));
	});

const genCommand = new Command("gen")
	.description("校验 e2e-cases.yaml 格式")
	.argument("<file>", "e2e-cases.yaml 文件路径")
	.action((file: string) => {
		if (!existsSync(file)) {
			logError(`文件不存在: ${file}`);
			process.exit(1);
		}
		const content = readFileSync(file, "utf-8");
		const parsed = parseE2eCases(content);
		const errors = validateE2eCases(parsed);
		if (errors.length > 0) {
			logError("格式校验失败:");
			for (const err of errors) {
				logError(`  [${err.type}] ${err.message}`);
			}
			process.exit(1);
		}
		const stepCount = parsed.cases.reduce((sum, c) => sum + c.steps.length, 0);
		const pendingMocks = parsed.cases.flatMap((c) =>
			c.mock
				.filter((m) => m.response === "pending")
				.map((m) => `${c.case_id}: ${m.method} ${m.url}`),
		);
		if (pendingMocks.length > 0) {
			logWarn(`${pendingMocks.length} 个 mock 数据待填充:`);
			for (const p of pendingMocks) logWarn(`  ⚠ ${p}`);
		}
		logSuccess(`校验通过: ${parsed.cases.length} 个 Case, ${stepCount} 个步骤`);
	});

/** Best-effort synchronous wait (used between SIGTERM and the port re-check). */
function sleepSync(ms: number): void {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		/* spin */
	}
}

/**
 * Kill the process group recorded by start-app.
 *
 * start-app spawns with detached:true, shell:true, so the recorded pid is a
 * process-group leader and the actual server (the one holding the port) is a
 * child of that shell. Signalling only the shell pid leaves the server alive
 * and the port bound. Killing the whole group (-pid) takes the server down
 * too. Falls back to the single pid if the group is already gone.
 */
function killProcessGroup(pid: number): boolean {
	try {
		process.kill(-pid, "SIGTERM");
		logSuccess(`已停止进程组 (PGID: ${pid})`);
		return true;
	} catch {
		try {
			process.kill(pid, "SIGTERM");
			logSuccess(`已停止进程 (PID: ${pid})`);
			return true;
		} catch {
			logWarn(`进程 ${pid} 已不存在`);
			return false;
		}
	}
}

/**
 * Guarantee a port is released by killing whatever still listens on it.
 * Belt-and-suspenders for stale pid files or children that escaped the group.
 * SIGTERM first, then SIGKILL if the port is still bound.
 */
function killPortListeners(port: number): void {
	const lsofPids = (): string[] => {
		try {
			const out = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, {
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			});
			return out.trim().split(/\s+/).filter(Boolean);
		} catch {
			return [];
		}
	};

	let pids = lsofPids();
	if (pids.length === 0) {
		logSuccess(`端口 ${port} 已释放`);
		return;
	}
	for (const sig of ["SIGTERM", "SIGKILL"] as const) {
		for (const p of pids) {
			try {
				process.kill(Number(p), sig);
			} catch {
				/* already gone */
			}
		}
		if (sig === "SIGTERM") {
			sleepSync(300);
			pids = lsofPids();
			if (pids.length === 0) {
				logSuccess(`端口 ${port} 已释放`);
				return;
			}
		}
	}
	logSuccess(`已强制释放端口 ${port}`);
}

/** Parse the TCP port from a URL. Defaults by protocol when no explicit port. */
function parsePortFromUrl(url: string): number | null {
	try {
		const u = new URL(url);
		if (u.port) return Number.parseInt(u.port, 10);
		return u.protocol === "https:" ? 443 : 80;
	} catch {
		return null;
	}
}

/** Return a copy of `url` with its port replaced. Preserves host/path. */
function setUrlPort(url: string, port: number): string {
	const u = new URL(url);
	u.port = String(port);
	return u.toString();
}

/** Return the processes currently listening on a TCP port (lsof + ps). */
/** 判断 URL 是否指向本地（localhost / 127.0.0.1）。远程代理 URL 跳过端口冲突检查。 */
function isLocalhostUrl(url: string): boolean {
	try {
		const u = new URL(url);
		return (
			u.hostname === "localhost" ||
			u.hostname === "127.0.0.1" ||
			u.hostname === "0.0.0.0"
		);
	} catch {
		return false;
	}
}

function getPortOccupants(port: number): { pid: number; command: string }[] {
	let pids: string[] = [];
	try {
		const out = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, {
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		pids = out.trim().split(/\s+/).filter(Boolean);
	} catch {
		return [];
	}
	return pids.map((p) => {
		let command = "(unknown)";
		try {
			command = execSync(`ps -p ${p} -o comm=`, {
				encoding: "utf-8",
				stdio: ["ignore", "pipe", "ignore"],
			}).trim();
		} catch {
			/* process may have exited */
		}
		return { pid: Number(p), command };
	});
}

/** Ask the OS for a free TCP port by briefly opening a listener on :0. */
async function findFreePort(): Promise<number> {
	const net = await import("node:net");
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			srv.close();
			if (addr && typeof addr === "object") resolve(addr.port);
			else reject(new Error("无法获取空闲端口"));
		});
	});
}

function formatOccupants(
	occupants: { pid: number; command: string }[],
): string {
	return occupants.map((o) => `PID ${o.pid} (${o.command})`).join(", ");
}

/**
 * Decide how to handle a pre-existing occupant of the configured port.
 * - --kill-occupant flag → kill
 * - interactive TTY → prompt the user (1=kill, 2=new port)
 * - non-interactive (agent/Bash) → abort, exit 2 so the caller can ask
 *   the user and re-run with a flag.
 */
async function choosePortAction(
	port: number,
	killOccupant?: boolean,
): Promise<"kill" | "newport" | "abort"> {
	if (killOccupant) return "kill";
	if (stdin.isTTY) {
		const rl = createInterface({ input: stdin, output: stdout });
		const ans = await new Promise<string>((resolve) => {
			rl.question(
				`[superharness] 端口 ${port} 被占用。选择: [1] kill 后启动  [2] 用新端口启动 (默认 1): `,
				(a) => {
					rl.close();
					resolve(a.trim());
				},
			);
		});
		return ans === "2" ? "newport" : "kill";
	}
	return "abort";
}

const startAppCommand = new Command("start-app")
	.description("后台启动应用并等待就绪（端口被占用时可 kill 或换端口）")
	.requiredOption("--cmd <command>", "启动命令")
	.requiredOption("--url <url>", "目标 URL（用于就绪检测）")
	.option("--timeout <seconds>", "超时秒数", "30")
	.option("--pid-file <path>", "PID 文件路径", ".e2e-app.pid")
	.option("--log-file <path>", "dev server 日志输出文件", ".e2e-app.log")
	.option("--kill-occupant", "端口被占用时直接 kill 占用进程后启动")
	.option("--port <port>", "用指定端口启动（数字或 auto=自动选空闲端口）")
	.action(
		async (opts: {
			cmd: string;
			url: string;
			timeout: string;
			pidFile: string;
			logFile: string;
			port?: string;
			killOccupant?: boolean;
		}) => {
			const timeout = Number.parseInt(opts.timeout, 10);

			// Resolve the effective port + readiness URL before spawning. If the
			// configured port is already in use, either kill the occupant or
			// switch to a free port (via the PORT env var, which Vite/Next/
			// Express-style servers honor).
			let effectiveUrl = opts.url;
			let spawnEnv: NodeJS.ProcessEnv | undefined;

			const configuredPort = parsePortFromUrl(opts.url);
			// 远程代理 URL（非 localhost）的端口检查无意义——本地 dev server
			// 监听的是另一个端口，远程代理只是转发。跳过端口冲突检查。
			if (configuredPort && isLocalhostUrl(opts.url)) {
				if (opts.port) {
					// Explicit port override — bypass the configured port entirely.
					const newPort =
						opts.port === "auto"
							? await findFreePort()
							: Number.parseInt(opts.port, 10);
					if (!Number.isFinite(newPort) || newPort <= 0) {
						logError(`无效的 --port 值: ${opts.port}`);
						process.exit(1);
					}
					// A named (non-auto) port must be free.
					if (opts.port !== "auto" && getPortOccupants(newPort).length > 0) {
						logError(
							`指定的端口 ${newPort} 已被占用，请换一个或用 --port auto`,
						);
						process.exit(2);
					}
					spawnEnv = { ...process.env, PORT: String(newPort) };
					effectiveUrl = setUrlPort(opts.url, newPort);
					logSuccess(`E2E_EFFECTIVE_PORT=${newPort}`);
					log(`使用端口 ${newPort} 启动（PORT 环境变量传入，需服务支持）`);
				} else {
					const occupants = getPortOccupants(configuredPort);
					if (occupants.length > 0) {
						logWarn(
							`端口 ${configuredPort} 已被占用: ${formatOccupants(occupants)}`,
						);
						const action = await choosePortAction(
							configuredPort,
							opts.killOccupant,
						);
						if (action === "abort") {
							logError(
								`端口 ${configuredPort} 被占用。请重试: 加 --kill-occupant kill 后启动, 或加 --port auto 用新端口启动`,
							);
							process.exit(2);
						}
						if (action === "kill") {
							killPortListeners(configuredPort);
							log(`已释放端口 ${configuredPort}，继续启动`);
						} else {
							const newPort = await findFreePort();
							spawnEnv = { ...process.env, PORT: String(newPort) };
							effectiveUrl = setUrlPort(opts.url, newPort);
							logSuccess(`E2E_EFFECTIVE_PORT=${newPort}`);
							log(
								`使用新端口 ${newPort} 启动（PORT 环境变量传入，需服务支持）`,
							);
						}
					}
				}
			} else if (configuredPort && !isLocalhostUrl(opts.url)) {
				log("URL 指向远程主机，跳过本地端口冲突检查");
			}

			log(`启动应用: ${opts.cmd}`);
			const logFd = openSync(opts.logFile, "w");
			const child = spawn(opts.cmd, {
				detached: true,
				stdio: ["ignore", logFd, logFd],
				shell: true,
				...(spawnEnv ? { env: spawnEnv } : {}),
			});
			child.unref();

			if (!child.pid) {
				logError("启动失败: 无法获取进程 PID");
				process.exit(1);
			}

			writeFileSync(opts.pidFile, String(child.pid));
			log(`进程已启动 (PID: ${child.pid})，等待 ${effectiveUrl} 就绪...`);

			const ready = await waitForUrl(effectiveUrl, timeout);
			if (!ready) {
				logError(`超时 (${timeout}s): ${effectiveUrl} 未响应`);
				if (child.pid) killProcessGroup(child.pid);
				try {
					unlinkSync(opts.pidFile);
				} catch {
					/* ignore */
				}
				process.exit(1);
			}

			logSuccess(`应用就绪: ${effectiveUrl}`);
		},
	);

const stopAppCommand = new Command("stop-app")
	.description("停止应用进程并释放端口")
	.option("--pid-file <path>", "PID 文件路径", ".e2e-app.pid")
	.option("--port <number>", "应用监听端口，用于兜底释放")
	.action((opts: { pidFile: string; port?: string }) => {
		// 1. Kill the recorded process group so the actual server (a child of
		//    the spawn shell) dies and its port is released.
		let stoppedByPid = false;
		if (existsSync(opts.pidFile)) {
			const pid = Number.parseInt(
				readFileSync(opts.pidFile, "utf-8").trim(),
				10,
			);
			if (Number.isFinite(pid) && pid > 0) {
				stoppedByPid = killProcessGroup(pid);
			}
			try {
				unlinkSync(opts.pidFile);
			} catch {
				/* ignore */
			}
		}
		// 2. Port fallback: guarantee the port is released even if the pid
		//    group escaped or the pid file was stale/missing.
		if (opts.port) {
			const port = Number.parseInt(opts.port, 10);
			if (Number.isFinite(port) && port > 0) {
				killPortListeners(port);
			}
		} else if (!stoppedByPid && !existsSync(opts.pidFile)) {
			logWarn("PID 文件不存在且未指定 --port，无法清理");
		}
	});

const reportCommand = new Command("report")
	.description("校验并写入 e2e-report.json")
	.requiredOption("--input <path>", "输入 JSON 文件路径")
	.requiredOption("--output <path>", "输出文件路径")
	.action((opts: { input: string; output: string }) => {
		if (!existsSync(opts.input)) {
			logError(`输入文件不存在: ${opts.input}`);
			process.exit(1);
		}
		let data: unknown;
		try {
			data = JSON.parse(readFileSync(opts.input, "utf-8"));
		} catch {
			logError("输入文件不是有效的 JSON");
			process.exit(1);
		}
		const errors = validateReport(data);
		if (errors.length > 0) {
			logError("Report 格式校验失败:");
			for (const err of errors) {
				logError(`  ${err}`);
			}
			process.exit(1);
		}
		writeFileSync(opts.output, JSON.stringify(data, null, 2));
		const report = data as {
			summary: { passed: number; total: number };
		};
		logSuccess(
			`Report 已写入: ${opts.output} (${report.summary.passed}/${report.summary.total} 通过)`,
		);
	});

const authCommand = new Command("auth")
	.description("打开浏览器进行手动登录，保存登录态")
	.argument("<url>", "登录页面 URL")
	.option("--state-file <path>", "state 文件保存路径", "e2e-auth.json")
	.option("--check-only", "仅检查 agent-browser 可用性", false)
	.action(
		async (url: string, opts: { stateFile: string; checkOnly: boolean }) => {
			if (!isAgentBrowserAvailable()) {
				logError("agent-browser 未安装。请运行: npm i -g agent-browser");
				process.exit(1);
			}

			if (opts.checkOnly) {
				logSuccess("agent-browser 可用");
				return;
			}

			log(`正在打开浏览器: ${url}`);
			try {
				execFileSync("agent-browser", ["--headed", "open", url], {
					stdio: "inherit",
				});
				execFileSync("agent-browser", ["wait", "--load", "networkidle"], {
					stdio: "inherit",
				});
			} catch {
				logError("无法打开浏览器");
				process.exit(1);
			}

			log("请在浏览器中完成登录操作...");

			const rl = createInterface({ input: stdin, output: stdout });
			await new Promise<void>((resolve) => {
				rl.question("[superharness] 登录完成后按回车继续: ", () => {
					rl.close();
					resolve();
				});
			});

			try {
				execFileSync("agent-browser", ["state", "save", opts.stateFile], {
					stdio: "inherit",
				});
				logSuccess(`登录态已保存: ${opts.stateFile}`);
			} catch {
				logError("保存登录态失败");
				process.exit(1);
			}

			try {
				execSync("agent-browser close", { stdio: "ignore" });
			} catch {
				/* ignore */
			}
		},
	);

const calibrateCommand = new Command("calibrate")
	.description(
		"校准 E2E 配置：解析占位 URL、检查 auth、检查 profile、扫描 pending mock",
	)
	.option(
		"--config <path>",
		"e2e-config.yaml 文件路径",
		".superharness/e2e-config.yaml",
	)
	.option("--cases <path>", "e2e-cases.yaml 文件路径")
	.option("--task <dir>", "任务目录路径（用于定位 e2e-cases.yaml）")
	.action(
		async (opts: {
			config: string;
			cases?: string;
			task?: string;
		}) => {
			// 0. Read config
			if (!existsSync(opts.config)) {
				logError(`e2e-config.yaml 不存在: ${opts.config}`);
				log("请先运行 e2e-gen 生成配置");
				process.exit(1);
			}

			const configContent = readFileSync(opts.config, "utf-8");
			const config = parseE2eConfig(configContent);
			let configChanged = false;
			let configStr = configContent;

			// 1. Resolve placeholder base_url
			const baseUrl = config.app.base_url;
			const isPlaceholder =
				!baseUrl ||
				baseUrl === "TODO" ||
				baseUrl === "http://localhost:3000" ||
				baseUrl.startsWith("TODO");

			if (isPlaceholder && config.app.startup_cmd) {
				log("base_url 为占位值，启动 app 解析实际 URL...");
				const logFile = ".e2e-calibrate-startup.log";
				try {
					const child = spawn(config.app.startup_cmd, [], {
						shell: true,
						stdio: ["ignore", "pipe", "pipe"],
						detached: true,
					});

					// Wait for startup
					await new Promise((resolve) => setTimeout(resolve, 8000));

					// Try to read URL from logs
					let resolvedUrl = "";

					// Also check stdout if we captured it
					if (!resolvedUrl && child.stdout) {
						let stdoutContent = "";
						child.stdout.on("data", (data: Buffer) => {
							stdoutContent += data.toString();
						});
						await new Promise((resolve) => setTimeout(resolve, 2000));

						// Try common patterns
						const localhostMatch = stdoutContent.match(
							/(https?:\/\/(?:localhost|127\.0\.0\.1):\d+)/,
						);
						if (localhostMatch) {
							resolvedUrl = localhostMatch[1];
						}
					}

					// Kill the app
					try {
						if (child.pid) process.kill(-child.pid);
						else child.kill();
					} catch {
						try {
							child.kill();
						} catch {
							/* ignore */
						}
					}

					if (resolvedUrl) {
						logSuccess(`解析到 URL: ${resolvedUrl}`);
						configStr = configStr.replace(
							/base_url:\s*["']?.*["']?/,
							`base_url: "${resolvedUrl}"`,
						);
						configChanged = true;
					} else {
						logWarn("无法从启动日志解析 URL，请手动设置 base_url");
					}

					try {
						unlinkSync(logFile);
					} catch {
						/* ignore */
					}
				} catch {
					logWarn("启动 app 失败，跳过 URL 解析");
				}
			} else if (baseUrl && !isPlaceholder) {
				log("base_url 已是具体值，跳过解析");
			}

			// 2. Check auth state
			if (config.auth.needs_auth) {
				const stateFile =
					config.auth.state_file || ".superharness/e2e-auth.json";
				if (!existsSync(stateFile)) {
					logWarn(`需要登录但 auth state 不存在: ${stateFile}`);
					log(
						`请运行: superharness e2e auth "${config.auth.login_url || "<login-url>"}" --state-file ${stateFile}`,
					);
					if (config.auth.login_hint) {
						log(config.auth.login_hint);
					}
				} else {
					logSuccess(`auth state 存在: ${stateFile}`);
				}
			} else {
				log("无需登录，跳过 auth 检查");
			}

			// 3. Check case profiles
			const casesPath =
				opts.cases || (opts.task ? `${opts.task}/e2e-cases.yaml` : "");

			if (casesPath && existsSync(casesPath)) {
				const casesContent = readFileSync(casesPath, "utf-8");
				const parsed = parseE2eCases(casesContent);
				const caseProfile = parsed.profile;

				if (caseProfile && config.profiles) {
					if (config.profiles[caseProfile]) {
						logSuccess(`case profile "${caseProfile}" 在 config 中存在`);
					} else {
						logWarn(
							`case profile "${caseProfile}" 在 config 中不存在，请在 e2e-config.yaml 的 profiles 中添加`,
						);
					}
				}

				// 4. Scan pending mocks
				let pendingCount = 0;
				for (const c of parsed.cases) {
					for (const m of c.mock) {
						if (m.response === "pending") {
							pendingCount++;
							logWarn(
								`pending mock: case "${c.case_id}" url "${m.url}" (${m.method})`,
							);
						}
					}
				}
				if (pendingCount === 0) {
					logSuccess("无 pending mock");
				} else {
					logWarn(
						`共 ${pendingCount} 个 pending mock，需在 e2e-cases.yaml 中填写`,
					);
				}
			} else {
				log("未找到 e2e-cases.yaml，跳过 profile 和 pending mock 检查");
			}

			// 5. Write updated config
			if (configChanged) {
				writeFileSync(opts.config, configStr);
				logSuccess(`已更新 config: ${opts.config}`);
			}

			log("校准完成");
		},
	);

const verifyCommand = new Command("verify")
	.description(
		"一键执行 E2E 验证全流程（CLI 直接驱动，不依赖 AI agent 逐条执行）",
	)
	.requiredOption("--task <dir>", "任务目录路径")
	.option(
		"--config <path>",
		"e2e-config.yaml 文件路径",
		".superharness/e2e-config.yaml",
	)
	.option("--timeout <seconds>", "应用启动超时（覆盖 config）")
	.action(
		async (opts: {
			task: string;
			config: string;
			timeout?: string;
		}) => {
			const result = await runE2eVerify({
				taskDir: opts.task,
				configPath: opts.config,
				timeout: opts.timeout,
			});
			if (result.verdict === "error") {
				process.exit(1);
			}
			if (result.verdict === "fail") {
				process.exit(1);
			}
		},
	);

// ── Main command ──

export const e2eCommand = new Command("e2e")
	.description("E2E 测试工具")
	.addCommand(parseCommand)
	.addCommand(genCommand)
	.addCommand(startAppCommand)
	.addCommand(stopAppCommand)
	.addCommand(reportCommand)
	.addCommand(authCommand)
	.addCommand(calibrateCommand)
	.addCommand(verifyCommand);
