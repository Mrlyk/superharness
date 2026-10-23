import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
function fixture() {
	const markers = [
		"primary",
		"optional",
		"feedback",
		"human",
		"context",
		"error",
	]
		.map(
			(n) =>
				`<marker id="arrow-${n}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8z" fill="#1d63ff"/></marker>`,
		)
		.join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160"><style>text {font-family: Arial, sans-serif;font-size:18px} .code{font-family:monospace}</style><defs>${markers}</defs><rect width="320" height="160" fill="white"/><text x="15" y="30">中文调用</text><text x="15" y="60" class="code">request_id()</text><path data-connection="true" data-motion-order="0" d="M30 100 L280 100" stroke="#1d63ff" stroke-width="3" marker-end="url(#arrow-primary)"/><text x="90" y="140" data-motion-for="0">请求</text></svg>`;
}
test("static gate rejects external resources and malformed SVG", async () => {
	const { validateSvg } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/validate-svg.mjs"
	);
	assert.doesNotThrow(() => validateSvg(fixture()));
	for (const value of [
		fixture().replace("</svg>", "<script/></svg>"),
		fixture().replace('width="320"', 'width="400"'),
		fixture().replace(
			"</svg>",
			'<image href="https://example.com/a.png"/></svg>',
		),
		"<svg>",
	])
		assert.throws(() => validateSvg(value));
});
test("animated SVG and PNG preserve the source and Chinese labels", async () => {
	const { exportAnimated } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/svg2animated.mjs"
	);
	const { renderPng } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/render_svg.mjs"
	);
	const dir = mkdtempSync(join(tmpdir(), "svg-node-"));
	const source = join(dir, "source.svg");
	writeFileSync(source, fixture());
	try {
		const output = join(dir, "motion.svg");
		const report = exportAnimated({
			source,
			output,
			duration: 1,
			fps: 10,
			width: 320,
		});
		const svg = readFileSync(output, "utf8");
		assert.match(svg, /@keyframes motion-connection-0/);
		assert.match(svg, /motion-label-0-0/);
		assert.doesNotMatch(svg, /<script|<animate/);
		assert.equal(report.frame_count, 10);
		assert.equal(report.keyframe_count, 10);
		assert.equal(report.renderer, "SVG viewer");
		assert.equal(report.font_resolution, "viewer font stack");
		const png = join(dir, "preview.png");
		const meta = renderPng(source, png, 2);
		const bytes = readFileSync(png);
		assert.equal(bytes.readUInt32BE(16), 640);
		assert.equal(bytes.readUInt32BE(20), 320);
		assert.equal(meta.cjk_font.required, true);
		assert.equal(readFileSync(source, "utf8"), fixture());
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("GIF bytes contain the requested canvas, animation frames and infinite loop", async () => {
	const { exportGif } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/svg2gif.mjs"
	);
	const dir = mkdtempSync(join(tmpdir(), "gif-node-"));
	const source = join(dir, "source.svg");
	const output = join(dir, "motion.gif");
	writeFileSync(source, fixture());
	try {
		const report = exportGif({
			source,
			output,
			duration: 1,
			fps: 10,
			width: 320,
		});
		const data = readFileSync(output);
		assert.equal(data.subarray(0, 6).toString(), "GIF89a");
		assert.equal(data.readUInt16LE(6), 320);
		assert.equal(data.readUInt16LE(8), 160);
		let offset = 13 + (data[10] & 128 ? 3 * 2 ** ((data[10] & 7) + 1) : 0);
		let frames = 0;
		const delays = [];
		const skipBlocks = () => {
			while (data[offset]) offset += data[offset] + 1;
			offset++;
		};
		while (data[offset] !== 0x3b) {
			const type = data[offset++];
			if (type === 0x21) {
				const extension = data[offset++];
				if (extension === 0xf9) delays.push(data.readUInt16LE(offset + 2));
				skipBlocks();
			} else if (type === 0x2c) {
				frames++;
				const packed = data[offset + 8];
				offset += 9;
				if (packed & 128) offset += 3 * 2 ** ((packed & 7) + 1);
				offset++;
				skipBlocks();
			} else assert.fail(`invalid GIF block ${type}`);
		}
		assert.equal(frames, 10);
		assert.deepEqual(delays, Array(10).fill(10));
		assert.ok(data.includes(Buffer.from("NETSCAPE2.0")));
		assert.equal(report.cjk_font.required, true);
		assert.equal(readFileSync(source, "utf8"), fixture());
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
test("motion rejects invalid labels, non-integer timing and source overwrites", async () => {
	const { exportAnimated } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/svg2animated.mjs"
	);
	const dir = mkdtempSync(join(tmpdir(), "motion-invalid-"));
	const source = join(dir, "source.svg");
	const output = join(dir, "out.svg");
	try {
		writeFileSync(
			source,
			fixture().replace('data-motion-for="0"', 'data-motion-for="2"'),
		);
		assert.throws(
			() =>
				exportAnimated({ source, output, duration: 1, fps: 10, width: 320 }),
			/MOTION_LABEL/,
		);
		writeFileSync(source, fixture());
		assert.throws(
			() =>
				exportAnimated({ source, output, duration: 1.01, fps: 10, width: 320 }),
			/MOTION_FRAMES/,
		);
		assert.throws(
			() =>
				exportAnimated({
					source,
					output: source,
					duration: 1,
					fps: 10,
					width: 320,
				}),
			/MOTION_OUTPUT/,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
test("Chinese font injection preserves Latin monospace and rejects a missing explicit font", async () => {
	const { parseSvg, elements } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/svg-core.mjs"
	);
	const { injectCjkFont, resolveCjkFont } = await import(
		"../../../skills/delivery/draw-tech-svg/scripts/cjk_font.mjs"
	);
	const root = parseSvg(fixture());
	injectCjkFont(root, { family: "Test CJK", file: "/test.ttf" });
	const texts = [...elements(root)].filter((n) => n.localName === "text");
	assert.match(texts[0].getAttribute("style"), /Test CJK/);
	assert.equal(texts[1].getAttribute("style"), null);
	const old = process.env.DRAW_TECH_SVG_CJK_FONT_FILE;
	process.env.DRAW_TECH_SVG_CJK_FONT_FILE = "/missing-font.ttf";
	try {
		assert.throws(
			() => resolveCjkFont(new Set([0x4e2d])),
			/CJK_FONT_UNAVAILABLE/,
		);
	} finally {
		if (old === undefined)
			Reflect.deleteProperty(process.env, "DRAW_TECH_SVG_CJK_FONT_FILE");
		else process.env.DRAW_TECH_SVG_CJK_FONT_FILE = old;
	}
});
