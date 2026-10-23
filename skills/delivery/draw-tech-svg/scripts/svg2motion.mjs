#!/usr/bin/env node
import { extname } from "node:path";
import { main, parseMotionArgs } from "./svg-core.mjs";
import { exportAnimated } from "./svg2animated.mjs";
import { exportGif } from "./svg2gif.mjs";
main(import.meta.url, () => {
	const args = parseMotionArgs();
	let format = args.format || "svg";
	if (!["svg", "gif"].includes(format))
		throw new Error("MOTION_FORMAT: expected svg or gif");
	if (args.output) {
		const extension = extname(args.output).slice(1).toLowerCase();
		if (!["svg", "gif"].includes(extension))
			throw new Error("MOTION_OUTPUT: expected .svg or .gif");
		if (args.format && format !== extension)
			throw new Error("MOTION_FORMAT: format and extension conflict");
		format = extension;
	} else args.output = args.source.replace(/\.svg$/i, `-animated.${format}`);
	return format === "gif" ? exportGif(args) : exportAnimated(args);
});
