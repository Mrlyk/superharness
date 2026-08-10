import { describe, expect, it } from "vitest";
import tsupConfig from "../../../tsup.config";

describe("tsup config", () => {
	it("includes the qoder-user-prompt-submit hook entry", () => {
		expect(Array.isArray(tsupConfig)).toBe(true);
		const configs = tsupConfig as Array<{ entry?: Record<string, string> }>;
		expect(configs[1]?.entry).toMatchObject({
			"hooks/qoder-user-prompt-submit": "src/hooks/qoder-user-prompt-submit.ts",
		});
		expect(Object.keys(configs[1]?.entry ?? {})).toEqual([
			"hooks/session-start",
			"hooks/user-prompt-submit",
			"hooks/qoder-user-prompt-submit",
			"hooks/telemetry-stop",
		]);
	});

	it("includes the telemetry-stop hook entry", () => {
		const configs = tsupConfig as Array<{ entry?: Record<string, string> }>;
		expect(configs[1]?.entry).toMatchObject({
			"hooks/telemetry-stop": "src/hooks/telemetry-stop.ts",
		});
	});

	it("builds internal workers as independent unsplit entries", () => {
		const configs = tsupConfig as Array<{
			entry?: Record<string, string>;
			splitting?: boolean;
		}>;
		expect(configs[2]).toMatchObject({
			entry: {
				"internal/update-project": "src/internal/update-project.ts",
				"internal/telemetry-completion": "src/internal/telemetry-completion.ts",
			},
			splitting: false,
		});
	});
});
