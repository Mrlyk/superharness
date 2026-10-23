import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function fakeNpmPath(root: string): string {
	const bin = join(root, "tool-bin");
	mkdirSync(bin, { recursive: true });
	const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
	writeFileSync(
		join(bin, "npm"),
		`#!/bin/sh\nexport NPM_CONFIG_PREFIX=${quote(join(root, "global"))}\nexec ${quote(process.execPath)} ${quote(resolve("tests/fixtures/npm-tool-install.cjs"))} "$@"\n`,
		{ mode: 0o700 },
	);
	return `${bin}:${process.env.PATH ?? ""}`;
}
