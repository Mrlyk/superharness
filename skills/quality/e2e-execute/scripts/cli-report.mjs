import {
	existsSync,
	readFileSync,
	realpathSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

const labels = {
	passed: "通过",
	failed: "失败",
	blocked: "阻塞",
	"not-run": "未执行",
};
const escapeHtml = (value) =>
	String(value ?? "").replace(
		/[&<>"']/g,
		(char) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				char
			],
	);
const display = (value) =>
	typeof value === "string" ? value : JSON.stringify(value, null, 2);

// CLI 既可能返回对象，也可能返回 JSON 或原始请求头文本。
function redactText(value) {
	try {
		const parsed = JSON.parse(value);
		if (parsed && typeof parsed === "object") return redact(parsed);
	} catch {
		// 非 JSON 响应继续按常见认证头和 URL 凭据处理。
	}
	return value
		.replace(/(\b[a-z][a-z\d+.-]*:\/\/)[^\s/@]+@/gi, "$1[已脱敏]@")
		.replace(/\b(Bearer|Basic)\s+[^\s"'<>;,]+/gi, "$1 [已脱敏]")
		.replace(
			/\b((?:proxy-)?authorization|(?:set-)?cookie|x-api-key|api[-_]?key|access[-_]?key|password|secret|token)\s*[:=][^\r\n]*/gi,
			"$1: [已脱敏]",
		)
		.replace(
			/([?&](?:api[-_]?key|access[-_]?key|(?:access[-_]?)?token|password|secret|signature)=)[^&#\s"']*/gi,
			"$1[已脱敏]",
		);
}

function redact(value) {
	if (typeof value === "string") return redactText(value);
	if (Array.isArray(value)) return value.map(redact);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [
			key,
			/authorization|cookie|token|password|secret|signature|apikey|accesskey|privatekey/i.test(
				key.replace(/[-_\s]/g, ""),
			)
				? "[已脱敏]"
				: redact(item),
		]),
	);
}

function caseStatus(item) {
	if (!Array.isArray(item.steps) || item.steps.length === 0) return "not-run";
	for (const step of item.steps) {
		if (!Object.hasOwn(labels, step.status))
			throw new Error(`${item.id}: 无效的步骤状态`);
		if (
			step.status === "passed" &&
			(!step.action || !step.expected || !step.actual)
		)
			throw new Error(`${item.id}: 通过步骤缺少操作、预期或实际观察`);
	}
	// 后续观察不能抵消前置步骤失败。
	return (
		["failed", "blocked", "not-run"].find((status) =>
			item.steps.some((step) => step.status === status),
		) ?? "passed"
	);
}

function attachment(context, path) {
	if (typeof path !== "string" || !path || isAbsolute(path)) return null;
	const target = resolve(context.root, path);
	if (!target.startsWith(`${context.root}${sep}`) || !existsSync(target))
		return null;
	if (
		!realpathSync(target).startsWith(`${realpathSync(context.root)}${sep}`) ||
		!statSync(target).isFile()
	)
		return null;
	return relative(dirname(context.output), target)
		.split(sep)
		.map(encodeURIComponent)
		.join("/");
}

function requestView(call) {
	let path = String(call.url ?? "未记录").split("?")[0];
	const query = {};
	try {
		const url = new URL(String(call.url), "http://relative.local");
		path = url.pathname;
		// 重复参数保留为数组，避免报告丢失实际输入。
		for (const key of new Set(url.searchParams.keys())) {
			const values = url.searchParams.getAll(key);
			query[key] = values.length === 1 ? values[0] : values;
		}
	} catch {
		path = "地址格式无效";
	}
	const mode =
		call.mode === "mock"
			? "Mock"
			: call.mode === "real"
				? "真实"
				: "来源未记录";
	return `<details><summary>${escapeHtml(call.method ?? "")} ${escapeHtml(path)} · ${mode}</summary><h4>请求</h4><pre>${escapeHtml(display(redact({ query, body: call.request ?? "未采集" })))}</pre><h4>响应</h4><pre>${escapeHtml(display(redact(call.response ?? "未采集")))}</pre></details>`;
}

function caseRow(item, index, context) {
	const status = caseStatus(item);
	const video = attachment(context, item.video);
	const screenshots = (
		Array.isArray(item.screenshots)
			? item.screenshots
			: item.screenshot
				? [item.screenshot]
				: []
	)
		.map((path) => attachment(context, path))
		.filter(Boolean);
	const evidence = (item.evidence ?? [])
		.map((path) => {
			const href = attachment(context, path);
			// 本地附件路径只作证据说明；在线文档不保证可访问，避免点击 404。
			return href
				? `<span>${escapeHtml(path)}</span>`
				: `<span>附件缺失：${escapeHtml(path)}</span>`;
		})
		.join("<br>");
	const steps = (item.steps ?? [])
		.map(
			(step) =>
				`<li><strong>${escapeHtml(step.action)}</strong> <span class="status ${escapeHtml(step.status)}">${labels[step.status]}</span><div>预期：${escapeHtml(display(step.expected ?? "未记录"))}</div><div>实际：${escapeHtml(display(step.actual ?? "未记录"))}</div></li>`,
		)
		.join("");
	const requests = Array.isArray(item.requests) ? item.requests : null;
	const modes = new Set(requests?.map((call) => call.mode));
	const mode = !requests
		? "请求未采集"
		: !requests.length
			? "无接口调用"
			: modes.size === 1 && modes.has("mock")
				? "Mock"
				: modes.size === 1 && modes.has("real")
					? "真实"
					: "混合或来源未记录";
	const calls = requests?.length
		? `<button type="button" onclick="document.getElementById('calls-${index}').showModal()">请求/响应</button><dialog id="calls-${index}"><form method="dialog"><button autofocus>关闭</button></form><h3>${escapeHtml(item.id)} 请求/响应</h3>${requests.map(requestView).join("")}</dialog>`
		: "";
	return `<tr><td><strong>${escapeHtml(item.feature ?? item.id)}</strong><small>${escapeHtml([item.module, item.page, item.id].filter(Boolean).join(" / "))}</small></td><td>${escapeHtml(item.check ?? "未记录")}</td><td><ol>${steps || "<li>未执行</li>"}</ol><small>${mode}</small>${calls}<div class="evidence">${evidence}</div></td><td>${video ? `<video controls preload="metadata" src="${escapeHtml(video)}"></video>` : screenshots.length ? screenshots.map((src, n) => `<a class="shot-link" href="#shot-${index}-${n}" aria-label="查看大图"><img class="shot" src="${escapeHtml(src)}" alt="用例截图"></a>`).join("") : "未采集或文件缺失"}</td><td><span class="status ${status}">${labels[status]}</span></td></tr>`;
}

function elapsed(data) {
	const start = Date.parse(data.startedAt);
	const end = Date.parse(data.finishedAt);
	if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
		return "未记录";
	const seconds = Math.round((end - start) / 1000);
	return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function render(data, summary, context) {
	const total = summary.total;
	const rate = `${Math.round((summary.passed / total) * 100)}%`;
	const impacts = (data.impacts ?? [])
		.map(
			(item) =>
				`<tr><td>${escapeHtml(item.before)}</td><td>${escapeHtml(item.after)}</td><td>${escapeHtml(item.regression)}</td></tr>`,
		)
		.join("");
	const lightboxes = data.cases
		.map((item, index) => {
			const paths = Array.isArray(item.screenshots)
				? item.screenshots
				: item.screenshot
					? [item.screenshot]
					: [];
			return paths
				.map((path, n) => {
					const src = attachment(context, path);
					if (!src) return "";
					const id = `zoom-shot-${index}-${n}`;
					return `<div id="shot-${index}-${n}" class="lightbox">
<input type="radio" name="${id}" id="${id}-1" class="zoom-radio zoom-1" checked>
<input type="radio" name="${id}" id="${id}-2" class="zoom-radio zoom-2">
<input type="radio" name="${id}" id="${id}-3" class="zoom-radio zoom-3">
<div class="lightbox-toolbar"><label class="zoom-label zoom-label-1" for="${id}-1">适应</label><label class="zoom-label zoom-label-2" for="${id}-2">2x</label><label class="zoom-label zoom-label-3" for="${id}-3">3x</label><a class="zoom-label zoom-original" href="${escapeHtml(src)}" target="_blank" rel="noopener">原图</a><a class="lightbox-close" href="#" aria-label="关闭大图">×</a></div>
<div class="lightbox-stage"><img src="${escapeHtml(src)}" alt="用例截图"></div>
</div>`;
				})
				.join("");
		})
		.join("");
	return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5,user-scalable=yes"><title>${escapeHtml(data.title)}</title><style>
:root{font:15px/1.65 system-ui,-apple-system,"PingFang SC",sans-serif;color:#20242b;background:#f5f6f8}*{box-sizing:border-box}body{max-width:1440px;margin:0 auto;padding:32px}main{background:white;padding:32px;border-radius:12px}h1{font-size:26px;margin:0 0 8px}h2{font-size:20px;margin:30px 0 12px}h3{font-size:17px}h4{margin:12px 0 4px}p{white-space:pre-wrap}.metrics{display:flex;gap:16px;flex-wrap:wrap;margin:24px 0}.metric{background:#f3f5f8;padding:12px 20px;border-radius:6px;min-width:150px}.metric strong{display:block;font-size:22px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #dfe3e8;padding:12px;text-align:left;vertical-align:top}th{background:#f3f5f8}small{display:block;color:#68707d;font-size:13px}ol{margin:0;padding-left:20px}li{margin-bottom:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f5f7;padding:12px;max-height:55vh;overflow:auto;font:13px/1.5 monospace}.scroll{overflow-x:auto}.tests{min-width:900px}.tests td:nth-child(1){width:14%}.tests td:nth-child(2){width:17%}.tests td:nth-child(4){width:26%}video{width:100%;max-height:220px;background:#111}.shot{width:100%;max-height:220px;object-fit:contain;background:#fff;border:1px solid #dfe3e8;border-radius:4px;margin-bottom:6px}.shot-link{display:block;cursor:zoom-in}.lightbox{display:none;position:fixed;inset:0;z-index:100;background:#000d;padding:44px 24px 24px;align-items:center;justify-content:center;touch-action:pinch-zoom}.lightbox:target{display:flex}.zoom-radio{display:none}.lightbox-stage{width:95vw;height:92vh;overflow:auto;background:#1118;border-radius:6px;touch-action:pinch-zoom}.lightbox-stage img{display:block;margin:0 auto;max-width:100%;max-height:92vh;height:auto;background:#fff;border-radius:4px}.zoom-2:checked~.lightbox-stage img{max-width:none;max-height:none;width:190%;height:auto;margin:0}.zoom-3:checked~.lightbox-stage img{max-width:none;max-height:none;width:285%;height:auto;margin:0}.lightbox-toolbar{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:101;display:flex;gap:8px;align-items:center;background:#000b;border-radius:8px;padding:6px 10px}.lightbox-toolbar .zoom-label{color:#fff;padding:4px 10px;border:1px solid #fff5;border-radius:4px;cursor:pointer;font-size:14px;line-height:1.2}.zoom-1:checked~.lightbox-toolbar .zoom-label-1,.zoom-2:checked~.lightbox-toolbar .zoom-label-2,.zoom-3:checked~.lightbox-toolbar .zoom-label-3{background:#fff;color:#111}.zoom-original{text-decoration:none}.lightbox-close{color:#fff;font-size:26px;line-height:1;text-decoration:none;padding:0 4px}.status{white-space:nowrap;border-radius:4px;padding:2px 7px;font-size:13px}.passed{background:#e8f5ec;color:#25633b}.failed{background:#fdeceb;color:#a42e2e}.blocked,.not-run{background:#fff4dd;color:#855c15}.evidence{margin-top:10px;overflow-wrap:anywhere}button{font:inherit;cursor:pointer;border:1px solid #cbd1db;background:white;border-radius:5px;padding:5px 10px;margin-top:8px}dialog{width:min(900px,90vw);max-height:85vh;border:0;border-radius:10px;padding:24px}dialog::backdrop{background:#0006}dialog form{text-align:right}details{border-top:1px solid #dfe3e8;padding:12px 0}summary{cursor:pointer;overflow-wrap:anywhere}a{color:#245ca4}.limitations{background:#fff8e9;padding:12px 18px}@media(max-width:700px){body{padding:12px}main{padding:18px}}@media print{body,main{padding:0;background:white}button{display:none}}
</style></head><body><main><h1>${escapeHtml(data.title)}</h1><small>${escapeHtml(data.source ?? "需求来源未记录")}</small><div class="metrics"><div class="metric">Case 总数<strong>${total}</strong></div><div class="metric">总耗时<strong>${elapsed(data)}</strong></div><div class="metric">通过率<strong>${rate}</strong></div><div class="metric">结果<strong>${summary.passed} 通过 / ${summary.failed} 失败</strong><small>${summary.blocked} 阻塞 / ${summary.notRun} 未执行</small></div></div>
<h2>一、背景</h2><p>${escapeHtml(data.background ?? "未提供")}</p><p>环境：${escapeHtml(display(redact(data.environment ?? "未记录")))}</p><p>代码版本：${escapeHtml(display(data.revision ?? "未记录"))}</p>${data.limitations?.length ? `<div class="limitations">${data.limitations.map((item) => `<div>${escapeHtml(item)}</div>`).join("")}</div>` : ""}
<h2>二、影响范围</h2>${impacts ? `<div class="scroll"><table><thead><tr><th>修改前</th><th>修改后</th><th>回归重点</th></tr></thead><tbody>${impacts}</tbody></table></div>` : "<p>未提供</p>"}
<h2>三、自测内容</h2><div class="scroll"><table class="tests"><thead><tr><th>功能点</th><th>验证点</th><th>验证内容</th><th>自测录屏 / 截图</th><th>结果</th></tr></thead><tbody>${data.cases.map((item, index) => caseRow(item, index, context)).join("")}</tbody></table></div>${lightboxes}
<h2>四、发布计划</h2><p>${escapeHtml(data.release ?? "未提供")}</p><h2>五、回滚方案</h2><p>${escapeHtml(data.rollback ?? "未提供")}</p></main></body></html>`;
}

function main() {
	const [input, destination] = process.argv.slice(2);
	if (!input)
		throw new Error("用法：node cli-report.mjs <results.json> [report.html]");
	const root = dirname(resolve(input));
	const data = JSON.parse(readFileSync(input, "utf8"));
	if (!data.title || !Array.isArray(data.cases) || data.cases.length === 0)
		throw new Error("必须提供 title 和非空 cases");
	const ids = data.cases.map((item) => item.id);
	if (
		ids.some((id) => typeof id !== "string" || !id.trim()) ||
		new Set(ids).size !== ids.length
	)
		throw new Error("用例 ID 必须非空且唯一");
	const statuses = data.cases.map(caseStatus);
	const summary = {
		total: statuses.length,
		passed: 0,
		failed: 0,
		blocked: 0,
		notRun: 0,
	};
	for (const status of statuses)
		summary[status === "not-run" ? "notRun" : status]++;
	const output = resolve(destination ?? resolve(root, "test-report.html"));
	writeFileSync(output, render(data, summary, { root, output }), {
		flag: "wx",
	});
	process.stdout.write(`${JSON.stringify({ reportPath: output, summary })}\n`);
	process.exitCode = summary.passed === summary.total ? 0 : 1;
}

try {
	main();
} catch (error) {
	process.stderr.write(`${error.message}\n`);
	process.exitCode = 2;
}
