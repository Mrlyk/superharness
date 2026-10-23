#!/usr/bin/env node
import { renderPng } from "./render_svg.mjs";
import { main } from "./svg-core.mjs";
main(import.meta.url, () => {
	const [source, output] = process.argv.slice(2);
	if (!source || process.argv.length > 4)
		throw new Error("Usage: svg2png.mjs source.svg [output.png]");
	return renderPng(source, output || source.replace(/\.svg$/i, ".png"), 2);
});
