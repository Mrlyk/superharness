import { defineConfig } from "tsup";

export default defineConfig([
	{
		entry: { index: "src/index.ts" },
		format: ["esm"],
		target: "node20",
		outDir: "dist",
		clean: true,
		splitting: false,
		sourcemap: true,
		dts: false,
		noExternal: [/.*/],
		banner: {
			js: '#!/usr/bin/env node\nimport { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
		},
	},
	{
		entry: {
			"hooks/session-start": "src/hooks/session-start.ts",
			"hooks/user-prompt-submit": "src/hooks/user-prompt-submit.ts",
			"hooks/qoder-user-prompt-submit": "src/hooks/qoder-user-prompt-submit.ts",
		},
		format: ["esm"],
		target: "node20",
		outDir: "dist",
		splitting: false,
		sourcemap: true,
		dts: false,
		noExternal: [/.*/],
		banner: {
			js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
		},
	},
	{
		entry: {
			"internal/update-project": "src/internal/update-project.ts",
		},
		format: ["esm"],
		target: "node20",
		outDir: "dist",
		splitting: false,
		sourcemap: true,
		dts: false,
		noExternal: [/.*/],
		banner: {
			js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
		},
	},
]);
