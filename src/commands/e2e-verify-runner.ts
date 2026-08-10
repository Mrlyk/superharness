// e2e-verify-runner.ts
// E2E 验证全流程执行器：解析用例 → 创建目录 → 启动应用 → 初始化浏览器 →
// 逐个执行 case → 收集证据 → 写结果 → 清理 → 报告
// 步骤顺序由代码强制，不依赖 AI agent 遵守 prose 指令。

import { execSync, spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { log, logError, logSuccess, logWarn } from "../utils/log.js";
import {
	type E2eAssertion,
	type E2eCase,
	type E2eConfig,
	getAssertionType,
	getStepAction,
	isAgentBrowserAvailable,
	parseE2eCases,
	parseE2eConfig,
	validateE2eCases,
	validateE2eConfig,
} from "./e2e.js";

// ── 类型定义 ──

interface StepLog {
	seq: number;
	action: string;
	target: string;
	ok: boolean;
	duration_ms: number;
	error?: string;
	screenshot?: string;
}

interface CaseResult {
	case_id: string;
	result: "pass" | "fail" | "not-run";
	error?: { kind: string; message: string };
	steps: StepLog[];
	duration_ms: number;
}

interface IssueRecord {
	id: string;
	project: string;
	category: string;
	severity: "critical" | "major" | "minor";
	status: "pending";
	fix_round: number;
	result: "fail";
	error: { kind: string; message: string };
	detail: string;
	evidence: string;
}

// ── 浏览器交互 ──

/** 执行 agent-browser 命令，返回 stdout / stderr */
function browserCmd(
	args: string[],
	timeoutMs = 30000,
): {
	ok: boolean;
	stdout: string;
	stderr: string;
} {
	// eval 命令的 JS 参数太长，只显示命令名；其他命令完整输出
	const cmdDisplay = args[0] === "eval" ? "eval (JS)" : args.join(" ");
	log(`  agent-browser ${cmdDisplay}`);
	try {
		const result = spawnSync("agent-browser", args, {
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "pipe"],
			timeout: timeoutMs,
		});
		if (result.status === 0) {
			return { ok: true, stdout: (result.stdout ?? "").trim(), stderr: "" };
		}
		log(`  → FAIL (exit ${result.status})`);
		return {
			ok: false,
			stdout: (result.stdout ?? "").trim(),
			stderr:
				(result.stderr ?? "").trim() ||
				`agent-browser ${args.join(" ")} exited with code ${result.status}`,
		};
	} catch (e) {
		log(
			`  → ERROR: ${e instanceof Error ? e.message.substring(0, 80) : String(e)}`,
		);
		return {
			ok: false,
			stdout: "",
			stderr: e instanceof Error ? e.message : String(e),
		};
	}
}

// ── URL 构建 ──

/** 根据 routing_mode 构建完整 URL */
export function buildFullUrl(
	baseUrl: string,
	path: string,
	routingMode: string,
): string {
	const base = baseUrl.replace(/\/$/, "");
	if (routingMode === "hash") {
		// path 可能已经带 /#/ 前缀（e2e-gen 生成时已含），避免重复
		if (path.startsWith("/#/") || path.startsWith("#/")) {
			return `${base}/${path.replace(/^\/+/, "")}`;
		}
		return `${base}/#${path}`;
	}
	return `${base}${path}`;
}

// ── 元素查找 ──

/** 从 snapshot 输出中按 role + name 查找 @eN ref */
export function findRefByRoleName(
	snapshot: string,
	role: string,
	name: string,
): string | null {
	for (const line of snapshot.split("\n")) {
		const refMatch = line.match(/ref.e(\d+)/);
		if (!refMatch) continue;
		// 模糊匹配：role 不区分大小写，name 精确包含
		if (
			line.toLowerCase().includes(role.toLowerCase()) &&
			line.includes(name)
		) {
			return `@e${refMatch[1]}`;
		}
	}
	return null;
}

/** 从 snapshot 输出中按文本查找 @eN ref */
export function findRefByText(snapshot: string, text: string): string | null {
	for (const line of snapshot.split("\n")) {
		const refMatch = line.match(/ref.e(\d+)/);
		if (!refMatch) continue;
		if (line.includes(text)) {
			return `@e${refMatch[1]}`;
		}
	}
	return null;
}

// ── Mock 注入 ──

/** 从 URL 模式提取 API 名（用于 mock map 的 key） */
export function extractApiName(urlPattern: string): string {
	// **/mtop.demo.common.greycheck/** → mtop.demo.common.greycheck
	// /api/users → api/users
	const cleaned = urlPattern.replace(/\*\*/g, "").replace(/^\/+|\/+$/g, "");
	return cleaned || urlPattern;
}

/** 从 case 构建 mock map */
export function buildMockMap(
	case_: E2eCase,
): Record<string, { method: string; status: number; body: unknown }> {
	const map: Record<string, { method: string; status: number; body: unknown }> =
		{};
	for (const mock of case_.mock) {
		if (mock.response === "pending") continue;
		const apiName = extractApiName(mock.url);
		const body = autoWrapMtopBody(
			mock.url,
			mock.response.status,
			mock.response.body,
		);
		map[apiName] = {
			method: mock.method,
			status: mock.response.status,
			body,
		};
	}
	return map;
}

/** 检测 mtop API 并自动包装 body 为 {ret, data} 格式 */
export function autoWrapMtopBody(
	urlPattern: string,
	status: number,
	body: unknown,
): unknown {
	// 非 mtop API 不处理
	if (!urlPattern.includes("mtop.")) return body;
	// 已有 ret 字段，格式正确
	if (
		body &&
		typeof body === "object" &&
		"ret" in (body as Record<string, unknown>)
	) {
		return body;
	}
	// 自动包装
	const bodyObj = (body ?? {}) as Record<string, unknown>;
	// 提取 data：body.data 优先，否则用 body 本身（去掉 isSuccess）
	const data =
		bodyObj.data ??
		(() => {
			const { isSuccess: _, ...rest } = bodyObj;
			return rest;
		})();
	if (status >= 200 && status < 300) {
		return { ret: ["SUCCESS::调用成功"], data };
	}
	const msg = (bodyObj.message as string) ?? "系统异常";
	return { ret: [`FAIL::${msg}`], data: {} };
}

// fetch/XHR override 模板（内联，避免运行时文件路径解析）
const FETCH_XHR_MOCK_JS = `(function(){var m=__MOCK_JSON__;window.__sh_mock_intercepted=0;var f=window.fetch;window.fetch=function(i,n){var u=typeof i==='string'?i:(i&&i.url)||'';var mt=((n&&n.method)||'GET').toUpperCase();for(var p in m){if(u.includes(p)&&mt===m[p].method){window.__sh_mock_intercepted++;return Promise.resolve(new Response(JSON.stringify(m[p].body),{status:m[p].status,headers:{'Content-Type':'application/json'}}))}}return f.apply(this,arguments)};var oo=XMLHttpRequest.prototype.open;var os=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.open=function(mt,u){this.__m=(mt||'GET').toUpperCase();this.__u=u||'';return oo.apply(this,arguments)};XMLHttpRequest.prototype.send=function(b){for(var p in m){if(this.__u&&this.__u.includes(p)&&this.__m===m[p].method){window.__sh_mock_intercepted++;Object.defineProperty(this,'readyState',{get:function(){return 4}});Object.defineProperty(this,'status',{get:function(){return m[p].status}});Object.defineProperty(this,'responseText',{get:function(){return JSON.stringify(m[p].body)}});Object.defineProperty(this,'response',{get:function(){return JSON.stringify(m[p].body)}});var s=this;setTimeout(function(){if(s.onreadystatechange)s.onreadystatechange();if(s.onload)s.onload();s.dispatchEvent(new Event('load'))},0);return}};return os.apply(this,arguments)};window.__sh_mock_active=true})();`;

/** 注入 mock 并验证 */
function injectMocks(mockMap: Record<string, unknown>): boolean {
	if (Object.keys(mockMap).length === 0) return true;
	const keys = Object.keys(mockMap);
	log(`  mock 注入: ${keys.join(", ")}`);
	const json = JSON.stringify(mockMap);
	const js = FETCH_XHR_MOCK_JS.replace("__MOCK_JSON__", json);
	const r = browserCmd(["eval", js]);
	if (!r.ok) {
		logWarn(`  mock 注入失败: ${r.stderr}`);
		return false;
	}
	const probe = browserCmd(["eval", "window.__sh_mock_active"]);
	const ok = probe.ok && probe.stdout.includes("true");
	log(`  mock 注入${ok ? "成功" : "验证失败"}`);
	return ok;
}

/** 清理 mock */
function teardownMocks(): void {
	browserCmd(["network", "unroute"]);
}

/** 检查 mock 是否被拦截过（case 有 mock 时） */
function checkMockIntercepted(): boolean {
	const r = browserCmd(["eval", "window.__sh_mock_intercepted"]);
	const count = r.ok ? Number.parseInt(r.stdout, 10) || 0 : 0;
	log(`  mock 拦截计数: ${count}`);
	return count > 0;
}

// ── 截图 ──

/** 截图并验证文件写入，失败时从临时目录 fallback */
function takeScreenshot(screenshotsDir: string, name: string): boolean {
	const target = join(screenshotsDir, `${name}.png`);
	log(`  截图: ${name}.png`);
	browserCmd(["screenshot", target]);
	if (existsSync(target)) return true;
	// fallback: agent-browser 可能存到临时目录
	const tmpDir = `${process.env.HOME}/.agent-browser/tmp/screenshots`;
	if (existsSync(tmpDir)) {
		const files = readdirSync(tmpDir)
			.filter((f) => f.endsWith(".png"))
			.map((f) => ({ f, mtime: statSync(join(tmpDir, f)).mtimeMs }))
			.sort((a, b) => b.mtime - a.mtime);
		if (files.length > 0) {
			copyFileSync(join(tmpDir, files[0].f), target);
			return true;
		}
	}
	return false;
}

// ── 证据收集 ──

/** 收集 case 的证据文件（console 错误、DOM 快照、失败网络请求） */
function collectEvidence(caseDir: string): void {
	const errorsResult = browserCmd(["errors", "--json"], 10000);
	writeFileSync(
		join(caseDir, "console-errors.json"),
		errorsResult.ok ? errorsResult.stdout : "[]",
	);

	const snapshotResult = browserCmd(["snapshot"], 10000);
	writeFileSync(
		join(caseDir, "dom-snapshot.txt"),
		snapshotResult.ok ? snapshotResult.stdout : "",
	);

	const networkResult = browserCmd(
		["network", "requests", "--status", "400-599", "--json"],
		10000,
	);
	writeFileSync(
		join(caseDir, "network-failed.json"),
		networkResult.ok ? networkResult.stdout : "[]",
	);
}

// ── Auth 过期检测 ──

/** 检测 auth 是否过期（HTTP 401/403 或重定向到登录页） */
function checkAuthExpired(config: E2eConfig): boolean {
	const urlResult = browserCmd(["get", "url"]);
	if (urlResult.ok && config.auth.login_url) {
		try {
			const loginHost = new URL(config.auth.login_url).hostname;
			if (urlResult.stdout.toLowerCase().includes(loginHost)) return true;
		} catch {
			// login_url 无效，跳过
		}
	}
	// 检测 401/403 响应
	const netResult = browserCmd(
		["network", "requests", "--status", "401-403", "--json"],
		10000,
	);
	if (netResult.ok) {
		try {
			const reqs = JSON.parse(netResult.stdout);
			if (Array.isArray(reqs) && reqs.length > 0) return true;
		} catch {
			// 忽略解析失败
		}
	}
	return false;
}

// ── 步骤执行 ──

/** 执行单个步骤，返回成功/失败 */
function executeStep(
	action: string,
	params: unknown,
	config: E2eConfig,
): { ok: boolean; error?: string } {
	switch (action) {
		case "open": {
			const path = String(params);
			log(`  step: open ${path}`);
			const fullUrl = buildFullUrl(
				config.app.base_url,
				path,
				config.app.routing_mode,
			);
			// open 超时重试：间歇性 networkidle 超时是常见问题
			const maxRetries = 3;
			for (let attempt = 1; attempt <= maxRetries; attempt++) {
				const r = browserCmd(["open", fullUrl]);
				if (r.ok) {
					browserCmd(["wait", "--load", "networkidle"], 15000);
					return { ok: true };
				}
				const isTimeout =
					r.stderr.includes("timed out") || r.stdout.includes("timed out");
				if (!isTimeout || attempt === maxRetries) {
					return { ok: false, error: r.stderr || r.stdout };
				}
				logWarn(`  open 超时，重试 (${attempt + 1}/${maxRetries})...`);
			}
			return { ok: false, error: "open 重试耗尽" };
		}
		case "click": {
			const p = params as {
				role?: string;
				name?: string;
				text?: string;
			};
			log(`  step: click ${p.role ?? "text"}="${p.name ?? p.text}"`);
			const snapshot = browserCmd(["snapshot", "-i"]);
			if (!snapshot.ok) return { ok: false, error: "无法获取页面快照" };
			const ref =
				p.role && p.name
					? findRefByRoleName(snapshot.stdout, p.role, p.name)
					: p.text
						? findRefByText(snapshot.stdout, p.text)
						: null;
			if (!ref) return { ok: false, error: `未找到元素: ${JSON.stringify(p)}` };
			log(`  → 找到元素 ${ref}`);
			const r = browserCmd(["click", ref]);
			if (!r.ok) return { ok: false, error: r.stderr };
			// 等待页面渲染（click 可能触发 API 调用和重渲染）
			browserCmd(["wait", "--load", "networkidle"], 15000);
			return { ok: true };
		}
		case "fill": {
			const p = params as {
				role: string;
				name: string;
				value: string;
			};
			log(`  step: fill ${p.role}="${p.name}" value="${p.value}"`);
			const snapshot = browserCmd(["snapshot", "-i"]);
			if (!snapshot.ok) return { ok: false, error: "无法获取页面快照" };
			const ref = findRefByRoleName(snapshot.stdout, p.role, p.name);
			if (!ref)
				return {
					ok: false,
					error: `未找到元素: ${JSON.stringify({ role: p.role, name: p.name })}`,
				};
			const r = browserCmd(["fill", ref, p.value]);
			if (r.ok) {
				browserCmd(["wait", "--load", "networkidle"], 15000);
				return { ok: true };
			}
			// agent-browser fill 可能不触发 React onChange，用 native value setter fallback
			const fillJs = `(function(){var els=document.querySelectorAll('input,textarea');for(var i=0;i<els.length;i++){var el=els[i];var label=el.getAttribute('aria-label')||el.getAttribute('placeholder')||'';var role=el.getAttribute('role')||'';if(label.includes(${JSON.stringify(p.name)})||role===${JSON.stringify(p.role)}){var proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,'value').set;setter.call(el,${JSON.stringify(p.value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true}}return false})()`;
			const fr = browserCmd(["eval", fillJs]);
			if (fr.ok && fr.stdout.includes("true")) {
				browserCmd(["wait", "--load", "networkidle"], 15000);
				return { ok: true };
			}
			return {
				ok: false,
				error: "fill 失败：agent-browser fill 和 native fallback 均未生效",
			};
		}
		case "select": {
			const p = params as {
				role: string;
				name: string;
				value: string;
			};
			const snapshot = browserCmd(["snapshot", "-i"]);
			if (!snapshot.ok) return { ok: false, error: "无法获取页面快照" };
			const ref = findRefByRoleName(snapshot.stdout, p.role, p.name);
			if (!ref)
				return {
					ok: false,
					error: `未找到元素: ${JSON.stringify({ role: p.role, name: p.name })}`,
				};
			const r = browserCmd(["select", ref, p.value]);
			if (!r.ok) return { ok: false, error: r.stderr };
			browserCmd(["wait", "--load", "networkidle"], 15000);
			return { ok: true };
		}
		case "press": {
			const key = String(params);
			const r = browserCmd(["press", key]);
			return r.ok ? { ok: true } : { ok: false, error: r.stderr };
		}
		case "hover": {
			const p = params as { role: string; name: string };
			const snapshot = browserCmd(["snapshot", "-i"]);
			if (!snapshot.ok) return { ok: false, error: "无法获取页面快照" };
			const ref = findRefByRoleName(snapshot.stdout, p.role, p.name);
			if (!ref) return { ok: false, error: `未找到元素: ${JSON.stringify(p)}` };
			const r = browserCmd(["hover", ref]);
			if (!r.ok) return { ok: false, error: r.stderr };
			browserCmd(["wait", "--load", "networkidle"], 15000);
			return { ok: true };
		}
		case "wait": {
			const p = params as { text?: string; url?: string };
			if (p.text) {
				const r = browserCmd(["wait", "--text", p.text]);
				return r.ok ? { ok: true } : { ok: false, error: r.stderr };
			}
			if (p.url) {
				const r = browserCmd(["wait", "--url", p.url]);
				return r.ok ? { ok: true } : { ok: false, error: r.stderr };
			}
			return { ok: true };
		}
		default:
			return { ok: false, error: `未知动作: ${action}` };
	}
}

// ── 断言评估 ──

/** 评估单个断言 */
export function evaluateAssertion(assertion: E2eAssertion): {
	passed: boolean;
	message: string;
} {
	const type = getAssertionType(assertion);
	switch (type) {
		case "url_matches": {
			const pattern = assertion.url_matches as string;
			const urlResult = browserCmd(["get", "url"]);
			if (!urlResult.ok) return { passed: false, message: "无法获取 URL" };
			const regex = new RegExp(String(pattern).replace(/\*/g, ".*"));
			return regex.test(urlResult.stdout)
				? { passed: true, message: "" }
				: {
						passed: false,
						message: `URL 不匹配: ${urlResult.stdout} (期望: ${pattern})`,
					};
		}
		case "visible": {
			const p = assertion.visible as {
				role?: string;
				name?: string;
				text?: string;
			};
			// text 类断言用 DOM 查询（accessibility tree 可能不显示 antd Tag/Alert）
			if (p.text) {
				const r = browserCmd([
					"eval",
					`document.body.innerText.indexOf(${JSON.stringify(p.text)})>-1`,
				]);
				return r.ok && r.stdout.includes("true")
					? { passed: true, message: "" }
					: { passed: false, message: `文本不可见: ${p.text}` };
			}
			// role + name: 优先用 snapshot -i 查找交互元素
			if (p.role && p.name) {
				const snapshot = browserCmd(["snapshot", "-i"]);
				if (snapshot.ok) {
					const ref = findRefByRoleName(snapshot.stdout, p.role, p.name);
					if (ref) return { passed: true, message: "" };
				}
			}
			// role only 或 snapshot 未找到: 用 eval 查 DOM
			// 覆盖非交互元素（如 alert、heading）和无障碍树中无 ref 的元素
			if (p.role) {
				const r = browserCmd([
					"eval",
					`document.querySelectorAll('[role=${JSON.stringify(p.role)}]').length>0`,
				]);
				if (r.ok && r.stdout.includes("true"))
					return { passed: true, message: "" };
			}
			return { passed: false, message: `元素不可见: ${JSON.stringify(p)}` };
		}
		case "not_visible": {
			const p = assertion.not_visible as {
				role?: string;
				name?: string;
				text?: string;
			};
			if (p.text) {
				const r = browserCmd([
					"eval",
					`document.body.innerText.indexOf(${JSON.stringify(p.text)})>-1`,
				]);
				return r.ok && r.stdout.includes("true")
					? { passed: false, message: `文本仍可见: ${p.text}` }
					: { passed: true, message: "" };
			}
			// role + name: 优先用 snapshot -i 查找
			if (p.role && p.name) {
				const snapshot = browserCmd(["snapshot", "-i"]);
				if (snapshot.ok) {
					const ref = findRefByRoleName(snapshot.stdout, p.role, p.name);
					if (ref)
						return {
							passed: false,
							message: `元素仍可见: ${JSON.stringify(p)}`,
						};
				}
			}
			// role only 或 snapshot 未找到: 用 eval 查 DOM
			if (p.role) {
				const r = browserCmd([
					"eval",
					`document.querySelectorAll('[role=${JSON.stringify(p.role)}]').length>0`,
				]);
				if (r.ok && r.stdout.includes("true"))
					return { passed: false, message: `元素仍可见: ${JSON.stringify(p)}` };
			}
			return { passed: true, message: "" };
		}
		case "text_present": {
			const text = String(assertion.text_present);
			log(`  断言: text_present="${text}"`);
			// 用 DOM 查询而非 get text（后者可能遗漏 antd 组件文本）
			const r = browserCmd([
				"eval",
				`document.body.innerText.indexOf(${JSON.stringify(text)})>-1`,
			]);
			return r.ok && r.stdout.includes("true")
				? { passed: true, message: "" }
				: { passed: false, message: `文本不存在: ${text}` };
		}
		case "no_fatal_console_error": {
			log("  断言: no_fatal_console_error");
			const errorsResult = browserCmd(["errors", "--json"], 10000);
			if (!errorsResult.ok) return { passed: true, message: "" };
			try {
				const errors = JSON.parse(errorsResult.stdout);
				const fatal = Array.isArray(errors)
					? errors.filter((e: { message?: string; text?: string }) => {
							const msg = (e.message ?? e.text ?? "").toLowerCase();
							return !msg.includes("favicon") && !msg.includes("net::err");
						})
					: [];
				return fatal.length === 0
					? { passed: true, message: "" }
					: { passed: false, message: `${fatal.length} 个控制台错误` };
			} catch {
				return { passed: true, message: "" };
			}
		}
		default:
			return { passed: false, message: `未知断言类型: ${type}` };
	}
}

// ── Case 执行 ──

/** 执行单个 case */
function executeCase(
	case_: E2eCase,
	config: E2eConfig,
	processDir: string,
): CaseResult {
	const startTime = Date.now();
	const steps: StepLog[] = [];
	let seq = 0;
	const caseDir = join(processDir, case_.case_id);
	const screenshotsDir = join(caseDir, "screenshots");
	mkdirSync(screenshotsDir, { recursive: true });

	// 检查 pending mock
	const hasPendingMock = case_.mock.some((m) => m.response === "pending");
	if (hasPendingMock) {
		logWarn(`Case "${case_.case_id}" 有 pending mock，跳过执行`);
		writeFileSync(
			join(caseDir, "summary.md"),
			`NOT-RUN — ${case_.goal}\n\n原因: 存在 pending mock`,
		);
		return {
			case_id: case_.case_id,
			result: "not-run",
			steps: [],
			duration_ms: Date.now() - startTime,
		};
	}

	// 设置 mock
	const mockMap = buildMockMap(case_);
	if (Object.keys(mockMap).length > 0) {
		if (!injectMocks(mockMap)) {
			logWarn(`Case "${case_.case_id}" mock 注入失败，继续执行`);
		}
	}

	// 执行步骤
	let stepFailed = false;
	for (const step of case_.steps) {
		seq++;
		const action = getStepAction(step);
		if (!action) {
			steps.push({
				seq,
				action: "unknown",
				target: JSON.stringify(step),
				ok: false,
				duration_ms: 0,
				error: "无效动作",
			});
			stepFailed = true;
			break;
		}

		const stepParams = step[action];
		const stepStart = Date.now();
		const result = executeStep(action, stepParams, config);
		const duration = Date.now() - stepStart;

		// DOM-changing step 后截图
		const isDomChanging = [
			"open",
			"click",
			"fill",
			"select",
			"press",
			"hover",
		].includes(action);
		if (isDomChanging) {
			takeScreenshot(screenshotsDir, `step-${seq}`);
		}

		const stepLog: StepLog = {
			seq,
			action,
			target: JSON.stringify(stepParams),
			ok: result.ok,
			duration_ms: duration,
			...(result.error ? { error: result.error } : {}),
			...(isDomChanging ? { screenshot: `screenshots/step-${seq}.png` } : {}),
		};
		steps.push(stepLog);

		// 写 steps.jsonl 实时记录（失败不影响执行）
		try {
			const jsonlPath = join(caseDir, "steps.jsonl");
			const existing = existsSync(jsonlPath)
				? readFileSync(jsonlPath, "utf-8")
				: "";
			writeFileSync(jsonlPath, `${existing + JSON.stringify(stepLog)}\n`);
		} catch {
			/* steps.jsonl 写入失败不影响执行 */
		}

		if (!result.ok) {
			stepFailed = true;
			break;
		}

		// open 步骤导航到新页面后，页面 JS 上下文重置，mock override 丢失。
		// 需要在页面加载后重新注入 mock。
		if (action === "open" && Object.keys(mockMap).length > 0) {
			injectMocks(mockMap);
		}

		// Auth 过期检测
		if (checkAuthExpired(config)) {
			writeFileSync(
				join(caseDir, "summary.md"),
				`ERROR — ${case_.goal}\n\n原因: Auth 过期`,
			);
			collectEvidence(caseDir);
			teardownMocks();
			return {
				case_id: case_.case_id,
				result: "not-run",
				error: { kind: "auth-expired", message: "Auth 过期，终止执行" },
				steps,
				duration_ms: Date.now() - startTime,
			};
		}
	}

	// 评估断言（仅当所有步骤通过时）
	let assertionFailed = false;
	let assertionMessage = "";
	if (!stepFailed) {
		// mock 拦截验证：case 有 mock 但从未被拦截，说明 mock URL pattern 不匹配
		if (Object.keys(mockMap).length > 0 && !checkMockIntercepted()) {
			collectEvidence(caseDir);
			teardownMocks();
			writeFileSync(
				join(caseDir, "summary.md"),
				`FAIL — ${case_.goal}\n\n失败: mock 未被拦截（URL pattern 不匹配 API 请求）`,
			);
			return {
				case_id: case_.case_id,
				result: "fail",
				error: {
					kind: "mock-not-intercepted",
					message:
						"mock 已注入但从未被拦截，URL pattern 可能不匹配实际 API 请求",
				},
				steps,
				duration_ms: Date.now() - startTime,
			};
		}
		takeScreenshot(screenshotsDir, "before-assert");
		for (const assertion of case_.expect) {
			const result = evaluateAssertion(assertion);
			if (!result.passed) {
				assertionFailed = true;
				assertionMessage = result.message;
				break;
			}
		}
	}

	// 收集证据
	collectEvidence(caseDir);

	// 清理 mock
	teardownMocks();

	// 判定结果
	let result: "pass" | "fail";
	let error: { kind: string; message: string } | undefined;
	if (stepFailed) {
		result = "fail";
		const failedStep = steps.find((s) => !s.ok);
		error = {
			kind: "element-not-found",
			message: failedStep?.error ?? "步骤执行失败",
		};
	} else if (assertionFailed) {
		result = "fail";
		error = { kind: "assertion", message: assertionMessage };
	} else {
		result = "pass";
	}

	// 写 summary.md
	try {
		writeFileSync(
			join(caseDir, "summary.md"),
			result === "pass"
				? `PASS — ${case_.goal}`
				: `FAIL — ${case_.goal}\n\n失败: ${error?.message ?? ""}`,
		);
	} catch {
		/* summary.md 写入失败不影响执行 */
	}

	return {
		case_id: case_.case_id,
		result,
		error,
		steps,
		duration_ms: Date.now() - startTime,
	};
}

// ── 结果写入 ──

/** 生成 run_id */
function generateRunId(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `run_${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}_${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}

/** 列出目录下的产物文件 */
function listArtifacts(caseDir: string): unknown[] {
	const artifacts: unknown[] = [];
	if (!existsSync(caseDir)) return artifacts;
	const collect = (dir: string, prefix: string) => {
		for (const entry of readdirSync(dir)) {
			const fullPath = join(dir, entry);
			const stat = statSync(fullPath);
			if (stat.isDirectory()) {
				collect(fullPath, `${prefix}${entry}/`);
			} else {
				artifacts.push({ file: `${prefix}${entry}`, bytes: stat.size });
			}
		}
	};
	collect(caseDir, "");
	return artifacts;
}

/** 写入三层结果 */
function writeResults(
	outputDir: string,
	runId: string,
	taskId: string,
	caseResults: CaseResult[],
	cases: E2eCase[],
	config: E2eConfig,
): void {
	const processDir = join(outputDir, "process");
	const issuesDir = join(outputDir, "issues");

	// process/index.json
	const processIndex = {
		schema_version: "eval-process/v1",
		config: {
			base_url: config.app.base_url,
			headless: config.browser.headless,
		},
		cases: caseResults.map((cr) => ({
			case_id: cr.case_id,
			result: cr.result,
			duration_ms: cr.duration_ms,
			dir: cr.case_id,
			artifacts: listArtifacts(join(processDir, cr.case_id)),
		})),
	};
	writeFileSync(
		join(processDir, "index.json"),
		JSON.stringify(processIndex, null, 2),
	);

	// issues/{id}.json + issues 索引
	const issues: IssueRecord[] = [];
	for (const cr of caseResults) {
		if (cr.result !== "fail" || !cr.error) continue;
		const case_ = cases.find((c) => c.case_id === cr.case_id);
		const failedStep = cr.steps.find((s) => !s.ok);
		const issueId =
			cr.error.kind === "assertion"
				? `${cr.case_id}--assertion`
				: `${cr.case_id}--step-${failedStep?.seq ?? 0}`;

		// 严重级别：核心流程 blocker → critical，其他 → major
		const isCoreFlow = ["submit", "login", "create", "save"].some((kw) =>
			cr.case_id.toLowerCase().includes(kw),
		);

		const issueDetail = {
			id: issueId,
			file: null,
			line: null,
			behavior: {
				requirement: case_?.goal ?? "",
				expected: case_?.expect.map((a) => JSON.stringify(a)).join("; "),
				actual: cr.error.message,
			},
			repro: cr.steps.map((s) => `${s.action} ${s.target}`),
			signals: [],
		};
		writeFileSync(
			join(issuesDir, `${issueId}.json`),
			JSON.stringify(issueDetail, null, 2),
		);

		issues.push({
			id: issueId,
			project: ".",
			category: "e2e-behavior",
			severity: isCoreFlow ? "critical" : "major",
			status: "pending",
			fix_round: 0,
			result: "fail",
			error: { kind: cr.error.kind, message: cr.error.message },
			detail: `issues/${issueId}.json`,
			evidence: `process/${cr.case_id}/`,
		});
	}

	// qa-issues.json
	const passed = caseResults.filter((c) => c.result === "pass").length;
	const failed = caseResults.filter((c) => c.result === "fail").length;
	const notRun = caseResults.filter((c) => c.result === "not-run").length;
	const verdict =
		failed > 0 ? "fail" : notRun === caseResults.length ? "error" : "pass";

	const qaIssues = {
		schema_version: "eval-result/v1",
		run: {
			run_id: runId,
			task_id: taskId,
			attempt_id: "attempt_1",
			verdict,
			error: null,
			meta: {
				started_at: new Date().toISOString(),
				duration_ms: caseResults.reduce((sum, cr) => sum + cr.duration_ms, 0),
				runner: "agent-browser",
				profile: "pc",
				headless: config.browser.headless,
			},
			projects: [
				{
					project: ".",
					provider: "frontend-e2e",
					verdict: verdict === "pass" ? "pass" : "fail",
					gate: { type: "all-hard-gates" },
					summary: {
						total: caseResults.length,
						passed,
						failed,
					},
				},
			],
		},
		issues,
	};
	writeFileSync(
		join(outputDir, "qa-issues.json"),
		JSON.stringify(qaIssues, null, 2),
	);
}

// ── 主入口 ──

/** E2E 验证全流程入口 */
export async function runE2eVerify(opts: {
	taskDir: string;
	configPath: string;
	timeout?: string;
}): Promise<{ verdict: string; outputDir: string }> {
	const { taskDir, configPath, timeout } = opts;

	// §1. 解析用例
	const casesPath = join(taskDir, "e2e-cases.yaml");
	if (!existsSync(casesPath)) {
		logError(`e2e-cases.yaml 不存在: ${casesPath}`);
		return { verdict: "error", outputDir: "" };
	}
	if (!existsSync(configPath)) {
		logError(`e2e-config.yaml 不存在: ${configPath}`);
		return { verdict: "error", outputDir: "" };
	}
	if (!isAgentBrowserAvailable()) {
		logError("agent-browser 未安装。请运行: npm i -g agent-browser");
		return { verdict: "error", outputDir: "" };
	}

	const configContent = readFileSync(configPath, "utf-8");
	const config = parseE2eConfig(configContent);
	const configErrors = validateE2eConfig(config);
	if (configErrors.length > 0) {
		logError("e2e-config.yaml 校验失败:");
		for (const err of configErrors) logError(`  ${err}`);
		return { verdict: "error", outputDir: "" };
	}

	const casesContent = readFileSync(casesPath, "utf-8");
	const parsed = parseE2eCases(casesContent);
	const casesErrors = validateE2eCases(parsed);
	if (casesErrors.length > 0) {
		logError("e2e-cases.yaml 格式校验失败:");
		for (const err of casesErrors) logError(`  ${err.message}`);
		return { verdict: "error", outputDir: "" };
	}

	log(`解析完成: ${parsed.cases.length} 个 Case`);

	// §2. 创建输出目录
	const runId = generateRunId();
	const outputDir = join(taskDir, "evals", runId);
	const processDir = join(outputDir, "process");
	const issuesDir = join(outputDir, "issues");
	mkdirSync(issuesDir, { recursive: true });
	mkdirSync(processDir, { recursive: true });
	for (const c of parsed.cases) {
		mkdirSync(join(processDir, c.case_id, "screenshots"), {
			recursive: true,
		});
	}
	log(`输出目录: ${outputDir}`);

	// §3. 启动应用
	const pidFile = join(taskDir, ".e2e-app.pid");
	const logFile = join(taskDir, ".e2e-app.log");
	const startupTimeout = timeout
		? Number.parseInt(timeout, 10)
		: config.app.startup_timeout_s;

	// 执行 pre_start
	for (const cmd of config.app.pre_start) {
		log(`pre_start: ${cmd}`);
		try {
			execSync(cmd, { stdio: "inherit", cwd: process.cwd() });
		} catch {
			logError(`pre_start 失败: ${cmd}`);
			return { verdict: "error", outputDir };
		}
	}

	// 通过 start-app 子命令启动（复用端口冲突处理逻辑）
	log(`启动应用: ${config.app.startup_cmd}`);
	const startCmd = [
		"superharness",
		"e2e",
		"start-app",
		"--cmd",
		`"${config.app.startup_cmd}"`,
		"--url",
		`"${config.app.base_url}"`,
		"--timeout",
		String(startupTimeout),
		"--pid-file",
		`"${pidFile}"`,
		"--log-file",
		`"${logFile}"`,
		"--kill-occupant",
	];
	try {
		execSync(startCmd.join(" "), {
			stdio: "inherit",
			timeout: (startupTimeout + 10) * 1000,
		});
	} catch {
		logError("应用启动失败");
		if (existsSync(logFile)) {
			log("最近日志:");
			try {
				const tail = execSync(`tail -30 "${logFile}"`, {
					encoding: "utf-8",
				});
				console.log(tail);
			} catch {
				// ignore
			}
		}
		return { verdict: "error", outputDir };
	}

	// §4. 初始化浏览器
	browserCmd(["close"]); // 先关闭已有实例
	const browserArgs: string[] = [];
	if (!config.browser.headless) browserArgs.push("--headed");
	if (configContent.includes("ignore_https_errors: true")) {
		browserArgs.push("--ignore-https-errors");
	}
	browserArgs.push("open", "about:blank");
	const launchResult = browserCmd(browserArgs);
	if (!launchResult.ok) {
		logError("浏览器启动失败");
		try {
			execSync(`superharness e2e stop-app --pid-file "${pidFile}"`, {
				stdio: "ignore",
			});
		} catch {
			/* ignore */
		}
		return { verdict: "error", outputDir };
	}
	// 设置 viewport
	if (config.browser.viewport.width && config.browser.viewport.height) {
		browserCmd([
			"set",
			"viewport",
			String(config.browser.viewport.width),
			String(config.browser.viewport.height),
		]);
	}
	if (config.browser.device) {
		browserCmd(["set", "device", config.browser.device]);
	}

	// §5. 加载 auth state
	if (config.auth.needs_auth) {
		const stateFile = config.auth.state_file;
		if (!existsSync(stateFile)) {
			logError(`需要登录态但文件不存在: ${stateFile}`);
			log(
				`请先运行: superharness e2e auth ${config.auth.login_url || config.app.base_url} --state-file ${stateFile}`,
			);
			browserCmd(["close"]);
			try {
				execSync(`superharness e2e stop-app --pid-file "${pidFile}"`, {
					stdio: "ignore",
				});
			} catch {
				/* ignore */
			}
			return { verdict: "error", outputDir };
		}
		log("加载登录态...");
		const loadResult = browserCmd(["state", "load", stateFile]);
		if (!loadResult.ok) {
			logError("加载登录态失败");
		} else {
			logSuccess("登录态已加载");
		}
	}

	// §6-§9 执行 case + 写结果（try/finally 保证清理）
	let runError: string | null = null;
	const caseResults: CaseResult[] = [];
	try {
		for (let ci = 0; ci < parsed.cases.length; ci++) {
			const c = parsed.cases[ci];
			// case 间重置页面：导航到 about:blank 确保 SPA 组件重新挂载
			// 第一个 case 跳过（预热刚加载完，状态干净）
			if (ci > 0) {
				browserCmd(["open", "about:blank"]);
			}
			log(`执行 Case: ${c.case_id} — ${c.goal}`);
			const result = executeCase(c, config, processDir);
			caseResults.push(result);
			if (result.result === "pass") {
				logSuccess(`PASS: ${c.case_id}`);
			} else if (result.result === "fail") {
				logError(`FAIL: ${c.case_id} — ${result.error?.message ?? ""}`);
			} else {
				logWarn(`NOT-RUN: ${c.case_id}`);
			}

			// auth 过期则终止整个 run
			if (result.error?.kind === "auth-expired") {
				logError("Auth 过期，终止剩余 case 执行");
				const idx = parsed.cases.indexOf(c);
				for (const rc of parsed.cases.slice(idx + 1)) {
					caseResults.push({
						case_id: rc.case_id,
						result: "not-run",
						steps: [],
						duration_ms: 0,
					});
				}
				break;
			}
		}

		// §7-§9. 写入结果
		const taskId = taskDir.split("/").pop() ?? "unknown";
		writeResults(outputDir, runId, taskId, caseResults, parsed.cases, config);
	} catch (e) {
		runError = e instanceof Error ? e.message : String(e);
		logError(`执行异常: ${runError}`);
		// 尝试写入部分结果
		try {
			const taskId = taskDir.split("/").pop() ?? "unknown";
			writeResults(outputDir, runId, taskId, caseResults, parsed.cases, config);
		} catch {
			/* 写结果也失败了，尽力而为 */
		}
	} finally {
		// §10. 清理 — 无论成功/失败/异常都必须执行
		log("清理: 停止应用 + 关闭浏览器");
		browserCmd(["close"]);
		// 只通过 PID 文件清理 dev server 进程组，不从 base_url 解析端口。
		// 远程代理 URL 的端口是代理端口而非 dev server 监听端口，
		// 传给 killPortListeners 会误杀无关进程（如 codex 的 HTTPS 出站连接）。
		try {
			execSync(`superharness e2e stop-app --pid-file "${pidFile}"`, {
				stdio: "ignore",
			});
		} catch {
			/* ignore */
		}
	}

	// §11. 报告
	const passed = caseResults.filter((c) => c.result === "pass").length;
	const failed = caseResults.filter((c) => c.result === "fail").length;
	const notRun = caseResults.filter((c) => c.result === "not-run").length;
	const verdict =
		failed > 0 ? "fail" : notRun === caseResults.length ? "error" : "pass";

	log("");
	log("════════════════════════════════════════");
	log(`E2E 验证结果: ${verdict.toUpperCase()}`);
	log(`  通过: ${passed} / ${caseResults.length}`);
	log(`  失败: ${failed}`);
	log(`  跳过: ${notRun}`);
	log(`  报告: ${join(outputDir, "qa-issues.json")}`);
	log("════════════════════════════════════════");

	return { verdict, outputDir };
}
