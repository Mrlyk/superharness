#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { prepareCjkFont, render } from "./cjk_font.mjs";
import { buildFrame, makeConfig } from "./motion.mjs";
import {
	gifenc,
	hashFile,
	main,
	parseMotionArgs,
	validatePaths,
	writeAtomic,
} from "./svg-core.mjs";
import { validateSvg } from "./validate-svg.mjs";
export function exportGif(args) {
	const reportPath = validatePaths(args, "gif");
	const hash = hashFile(args.source);
	const source = validateSvg(readFileSync(args.source, "utf8"));
	const font = prepareCjkFont(source);
	const config = makeConfig(args, source);
	if (config.width > 65535 || config.height > 65535)
		throw new Error("MOTION_ARGUMENTS: GIF dimensions exceed 65535");
	const gif = gifenc.GIFEncoder();
	const hashes = new Set();
	for (let index = 0; index < config.frame_count; index++) {
		const pixels = render(buildFrame(source, index, config), {
			width: config.width,
			background: "white",
			font,
		}).pixels;
		hashes.add(createHash("sha256").update(pixels).digest("hex"));
		const palette = gifenc.quantize(pixels, 256);
		const indexed = gifenc.applyPalette(pixels, palette);
		gif.writeFrame(indexed, config.width, config.height, {
			palette,
			delay: Math.round(1000 / config.fps),
			repeat: 0,
			dispose: 2,
		});
	}
	if (hashes.size < 2)
		throw new Error(
			"MOTION_FRAMES: rendered animation contains no visual change",
		);
	gif.finish();
	if (hashFile(args.source) !== hash) throw new Error("MOTION_SOURCE_MUTATED");
	writeAtomic(args.output, gif.bytes());
	const report = {
		source: resolve(args.source),
		source_sha256: hash,
		output: resolve(args.output),
		format: "GIF",
		width: config.width,
		height: config.height,
		duration_seconds: config.duration,
		fps: config.fps,
		frame_count: config.frame_count,
		loop: "infinite",
		connector_count: config.connector_count,
		renderer: "resvg + gifenc",
		cjk_font: font,
	};
	writeAtomic(reportPath, `${JSON.stringify(report, null, 2)}\n`);
	return { ...report, gif: args.output, report: reportPath };
}
main(import.meta.url, () => exportGif(parseMotionArgs()));
