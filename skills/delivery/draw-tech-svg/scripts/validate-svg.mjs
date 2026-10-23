#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { elements, main, parseSvg } from "./svg-core.mjs";
export const markerColors = {
	"arrow-primary": "#1d63ff",
	"arrow-optional": "#9498a0",
	"arrow-feedback": "#5b3a9b",
	"arrow-human": "#f59e0b",
	"arrow-context": "#52c41a",
	"arrow-error": "#ef4444",
};
export function validateSvg(source) {
	const root = parseSvg(source);
	const problems = [];
	const dimension = (name) => {
		const raw = root.getAttribute(name);
		if (
			!/^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+\-]?\d+)?(?:px)?$/i.test(raw || "")
		)
			return Number.NaN;
		return Number(raw.replace(/px$/, ""));
	};
	const width = dimension("width");
	const height = dimension("height");
	const view = (root.getAttribute("viewBox") || "")
		.trim()
		.split(/[\s,]+/)
		.map(Number);
	if (
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		width <= 0 ||
		height <= 0
	)
		problems.push("width/height 必须是正数或 px 数值");
	if (
		view.length !== 4 ||
		view.some((v) => !Number.isFinite(v)) ||
		view[2] <= 0 ||
		view[3] <= 0
	)
		problems.push("viewBox 必须包含 4 个有效数值");
	else if (
		Math.abs(width - view[2]) > 1e-9 * Math.max(width, view[2]) ||
		Math.abs(height - view[3]) > 1e-9 * Math.max(height, view[3])
	)
		problems.push("width/height 必须与 viewBox 宽高一致");
	const ids = new Set();
	const markers = new Set();
	const references = new Set();
	let styles = 0;
	for (const node of elements(root)) {
		const id = node.getAttribute("id");
		if (id) {
			if (ids.has(id)) problems.push(`重复 id: ${id}`);
			ids.add(id);
		}
		if (node.localName === "marker" && id) markers.add(id);
		if (
			[
				"animate",
				"animateMotion",
				"animateTransform",
				"set",
				"script",
			].includes(node.localName)
		)
			problems.push(`静态 SVG 禁止元素: ${node.localName}`);
		if (node.localName === "style") {
			styles++;
			const text = node.textContent;
			if (/@import|(?:https?:)?\/\//i.test(text))
				problems.push("style block 含外部依赖");
			if (
				/(?:^|[;{])\s*(?:animation|animation-name)\s*:|@(?:-webkit-)?keyframes\b/i.test(
					text,
				)
			)
				problems.push("静态 SVG 禁止 CSS animation");
		}
		for (const attr of Array.from(node.attributes)) {
			const name = attr.localName;
			const value = attr.value;
			if (/^on/i.test(name)) problems.push("静态 SVG 禁止事件处理属性");
			if (["marker-start", "marker-mid", "marker-end"].includes(name)) {
				const match = /^url\(#([^)]+)\)$/.exec(value.trim());
				if (match) references.add(match[1]);
				else problems.push("marker 值格式非法");
			}
			if (name === "href" && value.trim() && !/^(#|data:)/.test(value.trim()))
				problems.push("外部 href 依赖");
			if (/url\(/i.test(value) && /(?:https?:)?\/\//i.test(value))
				problems.push("外部 url 依赖");
		}
	}
	for (const id of Object.keys(markerColors))
		if (!markers.has(id)) problems.push(`缺少冻结 marker: ${id}`);
	for (const id of markers)
		if (!(id in markerColors)) problems.push(`出现契约外 marker: ${id}`);
	for (const id of references)
		if (!markers.has(id)) problems.push(`marker 引用未定义: ${id}`);
	if (!styles) problems.push("缺少内嵌 style block");
	if (problems.length) throw new Error(problems.join("\n"));
	return root;
}
main(import.meta.url, () => {
	validateSvg(readFileSync(process.argv[2], "utf8"));
	return { passed: true };
});
