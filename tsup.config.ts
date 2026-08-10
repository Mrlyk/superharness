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
		banner: { js: "#!/usr/bin/env node" },
	},
	{
		entry: {
			"hooks/session-start": "src/hooks/session-start.ts",
			"hooks/user-prompt-submit": "src/hooks/user-prompt-submit.ts",
			"hooks/qoder-user-prompt-submit": "src/hooks/qoder-user-prompt-submit.ts",
			"hooks/telemetry-stop": "src/hooks/telemetry-stop.ts",
		},
		format: ["esm"],
		target: "node20",
		outDir: "dist",
		splitting: false,
		sourcemap: true,
		dts: false,
	},
	{
		entry: {
			"internal/update-project": "src/internal/update-project.ts",
			"internal/telemetry-completion": "src/internal/telemetry-completion.ts",
		},
		format: ["esm"],
		target: "node20",
		outDir: "dist",
		splitting: false,
		sourcemap: true,
		dts: false,
	},
]);
