#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	baseOpacity,
	connectionOpacity,
	insertOverlays,
	labelOrder,
	makeConfig,
	orderedConnectors,
	overlay,
} from "./motion.mjs";
import {
	element,
	elements,
	hashFile,
	main,
	parseMotionArgs,
	serialize,
	validatePaths,
	writeAtomic,
} from "./svg-core.mjs";
import { validateSvg } from "./validate-svg.mjs";
function keyframes(name, values) {
	return `@keyframes ${name} {\n${values.map((value, index) => `  ${((index * 100) / values.length).toFixed(6)}% {opacity:${value.toFixed(4)};}`).join("\n")}\n  100% {opacity:${values[0].toFixed(4)};}\n}`;
}
function appendAnimation(node, value) {
	const style = (node.getAttribute("style") || "").replace(/[;\s]+$/, "");
	node.setAttribute("style", `${style ? `${style}; ` : ""}animation: ${value}`);
}
export function buildAnimatedSvg(source, config) {
	const root = source.cloneNode(true);
	const pairs = orderedConnectors(root);
	const group = insertOverlays(root, pairs);
	const rules = [];
	const values = (order, base) =>
		Array.from(
			{ length: config.frame_count },
			(_, index) => base * connectionOpacity(order, index, config),
		);
	for (const [node, order] of pairs) {
		const name = `motion-connection-${order}`;
		rules.push(keyframes(name, values(order, baseOpacity(node))));
		appendAnimation(node, `${name} ${config.duration}s linear infinite`);
		const phase = (order * 7) % 40;
		const item = overlay(root, node, { opacity: 1, phase });
		const overlayName = `motion-overlay-${order}`;
		const flowName = `motion-flow-${order}`;
		rules.push(
			keyframes(
				overlayName,
				values(order, 1).map((v) => Math.min(0.92, v)),
			),
		);
		rules.push(
			`@keyframes ${flowName} {0% {stroke-dashoffset:${-phase};} 100% {stroke-dashoffset:${-(phase + 40)};}}`,
		);
		appendAnimation(
			item,
			`${overlayName} ${config.duration}s linear infinite, ${flowName} ${40 / (4 * config.fps)}s linear infinite`,
		);
		group.appendChild(item);
	}
	let label = 0;
	for (const node of elements(root)) {
		const order = labelOrder(node, config);
		if (order === null) continue;
		const name = `motion-label-${order}-${label++}`;
		rules.push(keyframes(name, values(order, baseOpacity(node))));
		appendAnimation(node, `${name} ${config.duration}s linear infinite`);
	}
	const style = element(root, "style", {
		id: "motion-keyframes",
		"data-motion-generated": "true",
	});
	style.textContent = `\n${rules.join("\n\n")}\n`;
	root.insertBefore(style, root.firstChild);
	root.setAttribute("width", String(config.width));
	root.setAttribute("height", String(config.height));
	root.setAttribute("data-motion-output", "animated-svg");
	return root;
}
export function exportAnimated(args) {
	const reportPath = validatePaths(args, "svg");
	const hash = hashFile(args.source);
	const source = validateSvg(readFileSync(args.source, "utf8"));
	const config = makeConfig(args, source, false);
	const root = buildAnimatedSvg(source, config);
	if (hashFile(args.source) !== hash) throw new Error("MOTION_SOURCE_MUTATED");
	writeAtomic(args.output, serialize(root));
	const report = {
		source: resolve(args.source),
		source_sha256: hash,
		output: resolve(args.output),
		format: "SVG",
		animation_mode: "CSS keyframes",
		font_resolution: "viewer font stack",
		width: config.width,
		height: config.height,
		duration_seconds: config.duration,
		fps_reference: config.fps,
		frame_count: config.frame_count,
		keyframe_count: config.frame_count,
		renderer: "SVG viewer",
		loop: "infinite",
		connector_count: config.connector_count,
	};
	writeAtomic(reportPath, `${JSON.stringify(report, null, 2)}\n`);
	return { ...report, animated_svg: args.output, report: reportPath };
}
main(import.meta.url, () => exportAnimated(parseMotionArgs()));
