#!/usr/bin/env node
import { loadDependencies } from "./node-runtime.mjs";
try {
	await loadDependencies(
		import.meta.url,
		["@xmldom/xmldom", "@resvg/resvg-js", "gifenc", "fontkit"],
		{ checkOnly: true },
	);
	const { resolveCjkFont, verifyFont } = await import("./cjk_font.mjs");
	const font = resolveCjkFont(
		new Set([..."中文字体调用文本"].map((c) => c.codePointAt(0))),
	);
	verifyFont(font);
	console.log(
		JSON.stringify(
			{
				node: process.versions.node,
				animated_svg: true,
				png_export: true,
				gif_export: true,
				cjk_font: font,
			},
			null,
			2,
		),
	);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
