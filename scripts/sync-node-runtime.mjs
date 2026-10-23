import { readFileSync, writeFileSync } from "node:fs";
const targets = ["requirements/tech-spec-html", "delivery/draw-tech-svg"];
const source = readFileSync(
	new URL("./skill-node-runtime.mjs", import.meta.url),
	"utf8",
);
for (const target of targets) {
	const destination = new URL(
		`../skills/${target}/scripts/node-runtime.mjs`,
		import.meta.url,
	);
	if (process.argv.includes("--check")) {
		if (readFileSync(destination, "utf8") !== source)
			throw new Error(`Node runtime helper out of sync: ${target}`);
	} else writeFileSync(destination, source);
}
