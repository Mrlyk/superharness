import { createHash, randomUUID } from "node:crypto";
import {
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadDependencies } from "./node-runtime.mjs";
const [xml, resvg, gif, font] = await loadDependencies(import.meta.url, [
	"@xmldom/xmldom",
	"@resvg/resvg-js",
	"gifenc",
	"fontkit",
]);
export const { Resvg } = resvg;
export const gifenc = gif.default || gif;
export const fontkit = font.default || font;
export const SVG_NS = "http://www.w3.org/2000/svg";
export function parseSvg(source) {
	if (/<!DOCTYPE|<!ENTITY/i.test(source))
		throw new Error("SVG_XML: document types and entities are unsupported");
	const document = new xml.DOMParser({
		onError: () => {
			throw new Error("SVG_XML: malformed XML");
		},
	}).parseFromString(source, "image/svg+xml");
	const root = document.documentElement;
	if (!root || root.localName !== "svg" || root.namespaceURI !== SVG_NS)
		throw new Error("SVG_XML: root must be a namespaced svg");
	return root;
}
export const serialize = (root) =>
	new xml.XMLSerializer().serializeToString(root);
export function* elements(root) {
	yield root;
	for (const child of Array.from(root.childNodes))
		if (child.nodeType === 1) yield* elements(child);
}
export function element(root, tag, attrs = {}) {
	const node = root.ownerDocument.createElementNS(SVG_NS, tag);
	for (const [key, value] of Object.entries(attrs))
		node.setAttribute(key, String(value));
	return node;
}
export const hashFile = (path) =>
	createHash("sha256").update(readFileSync(path)).digest("hex");
export function writeAtomic(path, value) {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temp, value, { flag: "wx" });
		renameSync(temp, path);
	} finally {
		rmSync(temp, { force: true });
	}
}
export function main(moduleUrl, callback) {
	if (
		process.argv[1] &&
		realpathSync(process.argv[1]) === fileURLToPath(moduleUrl)
	) {
		try {
			console.log(JSON.stringify(callback(), null, 2));
		} catch (error) {
			console.error(error.message);
			process.exitCode = 1;
		}
	}
}
export function parseMotionArgs(args = process.argv.slice(2)) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			duration: { type: "string", default: "5.75" },
			fps: { type: "string", default: "20" },
			width: { type: "string", default: "960" },
			report: { type: "string" },
			format: { type: "string" },
		},
	});
	if (!positionals[0] || positionals.length > 2)
		throw new Error("MOTION_SOURCE: provide source.svg and optional output");
	return {
		source: positionals[0],
		output: positionals[1],
		duration: Number(values.duration),
		fps: Number(values.fps),
		width: Number(values.width),
		report: values.report,
		format: values.format,
	};
}
const actual = (path) => {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
};
export function validatePaths(args, format) {
	if (
		extname(args.source).toLowerCase() !== ".svg" ||
		extname(args.output || "").toLowerCase() !== `.${format}`
	)
		throw new Error("MOTION_OUTPUT: invalid source or output extension");
	const report = args.report || args.output.replace(/\.[^.]+$/, ".motion.json");
	if (new Set([args.source, args.output, report].map(actual)).size !== 3)
		throw new Error(
			"MOTION_OUTPUT: source, output and report paths must differ",
		);
	return report;
}
