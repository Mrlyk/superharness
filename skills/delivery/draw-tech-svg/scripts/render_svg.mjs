#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { prepareCjkFont, render } from "./cjk_font.mjs";
import { hashFile, main, parseSvg, writeAtomic } from "./svg-core.mjs";
export function renderPng(source, output, scale = 2) {
	if (!Number.isFinite(scale) || scale <= 0)
		throw new Error("PNG_SCALE: scale must be positive");
	let destination = resolve(output);
	try {
		destination = realpathSync(output);
	} catch {}
	if (realpathSync(source) === destination)
		throw new Error("PNG_OUTPUT: source and output must differ");
	const hash = hashFile(source);
	const root = parseSvg(readFileSync(source, "utf8"));
	const font = prepareCjkFont(root);
	const image = render(root, { scale, font });
	if (!image.width || !image.height) throw new Error("PNG_RENDER: empty image");
	if (hashFile(source) !== hash) throw new Error("PNG_SOURCE_MUTATED");
	writeAtomic(output, image.asPng());
	return { renderer: "resvg", cjk_font: font };
}
main(import.meta.url, () => {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { scale: { type: "string", default: "2" } },
	});
	if (positionals.length !== 2)
		throw new Error("Usage: render_svg.mjs source.svg output.png [--scale 2]");
	return renderPng(positionals[0], positionals[1], Number(values.scale));
});
