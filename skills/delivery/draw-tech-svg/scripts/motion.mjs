import { element, elements } from "./svg-core.mjs";
import { markerColors } from "./validate-svg.mjs";
export function orderedConnectors(root) {
	const explicit = [];
	const fallback = [];
	function visit(node, excluded) {
		const skip =
			excluded ||
			node.localName === "defs" ||
			node.getAttribute("data-motion") === "exclude" ||
			/legend/i.test(
				`${node.getAttribute("id")} ${node.getAttribute("class")}`,
			);
		if (
			!skip &&
			["path", "line", "polyline"].includes(node.localName) &&
			node.getAttribute("marker-end")
		) {
			fallback.push(node);
			if (node.getAttribute("data-connection") === "true") explicit.push(node);
		}
		for (const child of Array.from(node.childNodes))
			if (child.nodeType === 1) visit(child, skip);
	}
	visit(root, false);
	const nodes = explicit.length ? explicit : fallback;
	if (!nodes.length)
		throw new Error(
			"MOTION_CONNECTIONS: no eligible marker-ended connections found",
		);
	const pairs = nodes
		.map((node, index) => [
			node,
			explicit.length &&
			/^\d+$/.test(node.getAttribute("data-motion-order") || "")
				? Number(node.getAttribute("data-motion-order"))
				: explicit.length
					? Number.NaN
					: index,
		])
		.sort((a, b) => a[1] - b[1]);
	if (pairs.some(([, order], index) => order !== index))
		throw new Error(
			"MOTION_ORDER: connection order must be unique and contiguous from 0",
		);
	return pairs;
}
export function makeConfig(args, root, enforceBudget = true) {
	if (
		![args.duration, args.fps, args.width].every(
			(v) => Number.isFinite(v) && v > 0,
		) ||
		!Number.isInteger(args.width) ||
		!Number.isInteger(args.fps)
	)
		throw new Error(
			"MOTION_ARGUMENTS: positive duration, integer fps and width required",
		);
	const raw = args.duration * args.fps;
	const frames = Math.round(raw);
	if (Math.abs(raw - frames) > 1e-9 || frames < 8)
		throw new Error(
			"MOTION_FRAMES: duration × fps must be a whole number of at least 8 frames",
		);
	const view = (root.getAttribute("viewBox") || "")
		.trim()
		.split(/[\s,]+/)
		.map(Number);
	if (
		view.length !== 4 ||
		view.some((v) => !Number.isFinite(v)) ||
		view[2] <= 0 ||
		view[3] <= 0
	)
		throw new Error(
			"MOTION_VIEWBOX: four numeric values with positive dimensions required",
		);
	const height = Math.round((args.width * view[3]) / view[2]);
	const count = orderedConnectors(root).length;
	if (height < 1)
		throw new Error("MOTION_ARGUMENTS: output height must be positive");
	if (enforceBudget && args.width * height * frames > 600000000)
		throw new Error("MOTION_BUDGET: exceeds 600 million pixels");
	return {
		duration: args.duration,
		fps: args.fps,
		width: args.width,
		height,
		frame_count: frames,
		connector_count: count,
	};
}
export function connectionOpacity(order, index, config) {
	const build = Math.min(
		36,
		Math.max(config.connector_count * 3, Math.round(config.frame_count * 0.32)),
	);
	const start =
		1 + order * Math.max(1, Math.floor(build / config.connector_count));
	if (index < start) return 0;
	let opacity = Math.min(1, (index - start + 1) / 3);
	const reset = [1, 0.76, 0.52, 0.27, 0.03];
	const resetStart = config.frame_count - reset.length;
	if (index >= resetStart) opacity *= reset[index - resetStart];
	return opacity;
}
export function labelOrder(node, config) {
	if (!node.hasAttribute("data-motion-for")) return null;
	const raw = node.getAttribute("data-motion-for");
	const order = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
	if (!Number.isInteger(order) || order >= config.connector_count)
		throw new Error("MOTION_LABEL: invalid connection order");
	return order;
}
export function baseOpacity(node) {
	const raw = node.getAttribute("opacity");
	return raw && Number.isFinite(Number(raw)) ? Number(raw) : 1;
}
export function overlay(root, node, options) {
	const attrs = {};
	for (const key of ["d", "x1", "y1", "x2", "y2", "points", "transform"])
		if (node.hasAttribute(key)) attrs[key] = node.getAttribute(key);
	const width =
		Number((node.getAttribute("stroke-width") || "").replace(/px$/, "")) || 1.5;
	const marker = /^url\(#([^)]+)\)$/.exec(
		node.getAttribute("marker-end") || "",
	);
	Object.assign(attrs, {
		fill: "none",
		stroke:
			node.getAttribute("stroke") || markerColors[marker?.[1]] || "#1d63ff",
		"stroke-width": Math.max(3, width * 1.7).toFixed(2),
		"stroke-linecap": "round",
		"stroke-linejoin": "round",
		"stroke-dasharray": "12 28",
		"stroke-dashoffset": (-options.phase).toFixed(2),
		opacity: Math.min(0.92, options.opacity).toFixed(4),
		"pointer-events": "none",
	});
	return element(root, node.localName, attrs);
}
export function insertOverlays(root, pairs) {
	const group = element(root, "g", {
		id: "motion-overlays",
		"data-motion-generated": "true",
	});
	const targets = new Set(pairs.map(([node]) => node));
	const anchor = Array.from(root.childNodes).find(
		(node) =>
			node.nodeType === 1 &&
			[...elements(node)].some((child) => targets.has(child)),
	);
	root.insertBefore(group, anchor || null);
	return group;
}
function setOpacity(node, value) {
	node.setAttribute(
		"style",
		`${(node.getAttribute("style") || "").replace(/[;\s]+$/, "")};opacity:${(baseOpacity(node) * value).toFixed(4)} !important`,
	);
}
export function buildFrame(source, index, config) {
	const root = source.cloneNode(true);
	const pairs = orderedConnectors(root);
	const group = insertOverlays(root, pairs);
	for (const node of elements(root)) {
		const order = labelOrder(node, config);
		if (order !== null)
			setOpacity(node, connectionOpacity(order, index, config));
	}
	for (const [node, order] of pairs) {
		const opacity = connectionOpacity(order, index, config);
		setOpacity(node, opacity);
		if (opacity > 0)
			group.appendChild(
				overlay(root, node, { opacity, phase: (index * 4 + order * 7) % 40 }),
			);
		if (opacity < 0.999) node.removeAttribute("marker-end");
	}
	return root;
}
