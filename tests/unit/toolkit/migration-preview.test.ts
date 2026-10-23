import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { installSelection } from "../../../src/toolkit/install.js";
import { migrateToGlobal } from "../../../src/toolkit/migrate.js";

it("refuses a migration if the project changed after the displayed preview", async () => {
	const root = mkdtempSync(join(tmpdir(), "sh-preview-"));
	const context = {
		scope: "project" as const,
		projectDir: join(root, "project"),
		userDir: join(root, "user"),
		stateDir: join(root, "state"),
	};
	const packageRoot = process.cwd();
	try {
		installSelection({
			...context,
			packageRoot,
			platforms: ["codex"],
			skills: ["batch-grill-me"],
		});
		const preview = await migrateToGlobal(context, {
			packageRoot,
			dryRun: true,
		});
		installSelection({
			...context,
			packageRoot,
			platforms: ["codex"],
			skills: ["writing-plans"],
		});
		await expect(
			migrateToGlobal(context, {
				packageRoot,
				dryRun: false,
				expectedPlan: preview.fingerprint,
			}),
		).rejects.toThrow("预览");
		expect(
			existsSync(
				join(context.projectDir, ".agents/skills/superharness-writing-plans"),
			),
		).toBe(true);
		expect(existsSync(join(context.userDir, ".agents/skills"))).toBe(false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
