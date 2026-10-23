import { realpathSync } from "node:fs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDependencies } from "./node-runtime.mjs";
const [{ parse }] = await loadDependencies(import.meta.url, ["parse5"]);
const textContent = (node) =>
	node.nodeName === "#text"
		? node.value
		: (node.childNodes || []).map(textContent).join("");
export function inspect(path) {
	const source = readFileSync(path, "utf8");
	const root = parse(source);
	const ids = [];
	const anchors = [];
	const external = [];
	const headings = [];
	const jsonBlocks = [];
	const styles = [];
	let templates = 0;
	function visit(node) {
		const tag = node.tagName;
		const attrs = Object.fromEntries(
			(node.attrs || []).map((a) => [a.name, a.value]),
		);
		if (attrs.id) ids.push(attrs.id);
		if (tag === "a" && attrs.href?.startsWith("#"))
			anchors.push(attrs.href.slice(1));
		if (tag === "template") templates++;
		const key = [
			"script",
			"img",
			"iframe",
			"source",
			"video",
			"audio",
		].includes(tag)
			? "src"
			: tag === "link" && attrs.rel?.includes("stylesheet")
				? "href"
				: null;
		if (key && attrs[key] && !/^(data:|#|about:)/.test(attrs[key]))
			external.push(attrs[key]);
		if (tag === "h2") headings.push(textContent(node).trim());
		if (
			tag === "code" &&
			("data-json-example" in attrs || attrs.class?.includes("language-json"))
		)
			jsonBlocks.push(textContent(node).trim());
		if (tag === "style") styles.push(textContent(node));
		for (const child of node.childNodes || []) visit(child);
		if (node.content) visit(node.content);
	}
	visit(root);
	const issues = [];
	const warnings = [];
	const repeated = [
		...new Set(ids.filter((id, index) => ids.indexOf(id) !== index)),
	];
	const missing = [
		...new Set(anchors.filter((a) => a && !ids.includes(a))),
	].sort();
	if (repeated.length) issues.push({ duplicate_ids: repeated });
	if (missing.length) issues.push({ missing_anchors: missing });
	if (external.length) issues.push({ external_resources: external });
	const placeholders = [
		...new Set(source.match(/\{\{[A-Z][A-Z0-9_]*\}\}/g) || []),
	].sort();
	if (placeholders.length) issues.push({ unfilled_placeholders: placeholders });
	const expected = [
		"一、背景",
		"二、目标",
		"三、技术方案",
		"四、技术风险分析",
		"五、影响范围",
		"六、产研计划",
	];
	const chapters = headings
		.filter((h) => /[一二三四五六]、/.test(h))
		.map((h) => h.replace(/\s+/g, ""));
	if (
		JSON.stringify(chapters) !== JSON.stringify(expected) &&
		JSON.stringify(chapters) !== JSON.stringify(expected.slice(0, 5))
	)
		issues.push({ chapter_order: chapters });
	if (/<span\b[^>]*>\s*0[1-6]\s*<\/span>\s*<h2/.test(source))
		issues.push("正文一级标题前存在重复数字编号");
	jsonBlocks.forEach((block, index) => {
		try {
			JSON.parse(block);
		} catch {
			issues.push({ invalid_json: index, reason: "invalid JSON" });
		}
	});
	const css = styles.join("\n");
	const urls = [...css.matchAll(/url\(\s*['"]?([^)'"\s]+)/gi)]
		.map((m) => m[1])
		.filter((v) => !v.startsWith("data:") && !v.startsWith("#"));
	if (urls.length || /@import\s/i.test(css))
		issues.push({ external_css_reference: urls.length ? urls : ["@import"] });
	if (templates)
		warnings.push("仍有 template 节点：确认是运行所需，删除未使用的模板");
	return {
		file: resolve(path),
		passed: !issues.length,
		chapters: chapters.length,
		json_examples: jsonBlocks.length,
		issues,
		warnings,
		browser_required: [
			"实际15px字号与SVG缩放",
			"关键业务交互",
			"专注讲解/窄屏/打印",
		],
	};
}
if (
	process.argv[1] &&
	realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	try {
		if (process.argv.length !== 3)
			throw new Error("Usage: node check_html.mjs <file.html>");
		const result = inspect(process.argv[2]);
		console.log(JSON.stringify(result, null, 2));
		process.exitCode = result.passed ? 0 : 1;
	} catch (error) {
		console.log(JSON.stringify({ passed: false, error: error.message }));
		process.exitCode = 1;
	}
}
