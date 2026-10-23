import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
	Resvg,
	element,
	elements,
	fontkit,
	main,
	serialize,
} from "./svg-core.mjs";
const ranges = [
	[0x2e80, 0x2fdf],
	[0x3000, 0x303f],
	[0x3100, 0x312f],
	[0x3400, 0x4dbf],
	[0x4e00, 0x9fff],
	[0xf900, 0xfaff],
	[0xff00, 0xffef],
	[0x20000, 0x2fa1f],
	[0x30000, 0x3134f],
];
const probeText = "中文字体调用文本";
const containsCjk = (text) =>
	[...text].some((char) =>
		ranges.some(
			([a, b]) => char.codePointAt(0) >= a && char.codePointAt(0) <= b,
		),
	);
const knownFonts = [
	"/System/Library/Fonts/PingFang.ttc",
	"/System/Library/Fonts/Hiragino Sans GB.ttc",
	"/System/Library/Fonts/STHeiti Medium.ttc",
	"/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
	"/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf",
	"/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
];
function selection(path, needed, family) {
	if (!existsSync(path)) return null;
	try {
		const loaded = fontkit.openSync(path);
		const fonts = loaded.fonts || [loaded];
		const font = fonts.find(
			(item) =>
				(!family ||
					item.familyName.toLowerCase().includes(family.toLowerCase())) &&
				[...needed].every((point) => item.hasGlyphForCodePoint(point)),
		);
		return font
			? {
					family: font.familyName,
					file: resolve(path),
					resolver: "fontkit-local-font",
				}
			: null;
	} catch {
		return null;
	}
}
export function resolveCjkFont(needed) {
	const family = process.env.DRAW_TECH_SVG_CJK_FONT;
	const file = process.env.DRAW_TECH_SVG_CJK_FONT_FILE;
	if (file) {
		const result =
			family && selection(file.replace(/^~(?=\/)/, homedir()), needed, family);
		if (!result)
			throw new Error(
				"CJK_FONT_UNAVAILABLE: configured family/file does not cover all Chinese text",
			);
		return result;
	}
	const probe = spawnSync(
		"fc-match",
		[
			"--format",
			"%{file}",
			`${family || ""}:lang=zh-cn:charset=${[...needed].map((p) => p.toString(16)).join(" ")}`,
		],
		{ encoding: "utf8", timeout: 15000 },
	);
	const candidates = [
		probe.status === 0 ? probe.stdout.trim() : "",
		...knownFonts,
	];
	if (process.env.WINDIR)
		candidates.push(
			join(process.env.WINDIR, "Fonts/msyh.ttc"),
			join(process.env.WINDIR, "Fonts/simhei.ttf"),
		);
	for (const path of candidates) {
		if (!path) continue;
		const result = selection(path, needed, family);
		if (result) return result;
	}
	throw new Error(
		"CJK_FONT_UNAVAILABLE: no local font covers all Chinese characters",
	);
}
function chain(value, family) {
	const items = value
		.split(",")
		.map((v) => v.trim())
		.filter(Boolean);
	if (
		items.some(
			(v) =>
				v.replace(/^['"]|['"]$/g, "").toLowerCase() === family.toLowerCase(),
		)
	)
		return items.join(", ");
	const index = items.findIndex((v) =>
		[
			"serif",
			"sans-serif",
			"monospace",
			"cursive",
			"fantasy",
			"system-ui",
		].includes(v),
	);
	items.splice(index < 0 ? items.length : index, 0, JSON.stringify(family));
	return items.join(", ");
}
export function injectCjkFont(root, font) {
	const rewrite = (value) =>
		value.replace(
			/(font-family\s*:\s*)([^;}]+)/gi,
			(_all, prefix, value) => prefix + chain(value, font.family),
		);
	for (const node of elements(root)) {
		if (node.localName === "style")
			node.textContent = rewrite(node.textContent);
		if (node.hasAttribute("font-family"))
			node.setAttribute(
				"font-family",
				chain(node.getAttribute("font-family"), font.family),
			);
		if (node.hasAttribute("style"))
			node.setAttribute("style", rewrite(node.getAttribute("style")));
	}
	const style = element(root, "style", {
		"data-cjk-font": font.family,
		"data-cjk-font-file": font.file,
	});
	style.textContent = `text {font-family: ${JSON.stringify(font.family)}, sans-serif;}`;
	root.insertBefore(style, root.firstChild);
	for (const node of elements(root))
		if (
			["text", "tspan", "textPath"].includes(node.localName) &&
			containsCjk(node.textContent)
		) {
			const old = (node.getAttribute("style") || "")
				.replace(/font-family\s*:[^;}]+;?/gi, "")
				.replace(/[;\s]+$/, "");
			node.setAttribute(
				"style",
				`${old ? `${old}; ` : ""}font-family: ${JSON.stringify(font.family)} !important`,
			);
			node.setAttribute("data-cjk-font-render", font.family);
		}
}
export function render(root, options = {}) {
	const font = options.font;
	return new Resvg(serialize(root), {
		fitTo: options.width
			? { mode: "width", value: options.width }
			: { mode: "zoom", value: options.scale || 1 },
		background: options.background,
		font: {
			loadSystemFonts: true,
			fontFiles: font?.file ? [font.file] : [],
			defaultFontFamily: font?.family,
		},
	}).render();
}
export function verifyFont(font) {
	const image = (text) =>
		new Resvg(
			`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="100"><rect width="360" height="100" fill="white"/><text x="16" y="66" font-family="${font.family.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" font-size="48">${text}</text></svg>`,
			{
				font: {
					loadSystemFonts: false,
					fontFiles: [font.file],
					defaultFontFamily: font.family,
				},
			},
		).render().pixels;
	if (Buffer.from(image("中文字体")).equals(Buffer.from(image("调用文本"))))
		throw new Error("CJK_FONT_UNRENDERABLE: repeated fallback boxes");
}
export function prepareCjkFont(root) {
	const text = [...elements(root)]
		.filter((node) => node.localName === "text")
		.map((node) => node.textContent)
		.join("");
	if (!containsCjk(text))
		return { required: false, family: null, file: null, resolver: null };
	const needed = new Set(
		[...(text + probeText)].filter(containsCjk).map((c) => c.codePointAt(0)),
	);
	const font = resolveCjkFont(needed);
	verifyFont(font);
	injectCjkFont(root, font);
	return { required: true, ...font };
}
main(import.meta.url, () => {
	if (!process.argv.includes("--probe")) throw new Error("--probe is required");
	const font = resolveCjkFont(
		new Set([...probeText].map((c) => c.codePointAt(0))),
	);
	verifyFont(font);
	return font;
});
