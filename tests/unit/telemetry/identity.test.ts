import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveReporter } from "../../../src/telemetry/identity.js";

describe("resolveReporter", () => {
	let projectDir: string;

	beforeEach(() => {
		projectDir = mkdtempSync(join(tmpdir(), "sh-telemetry-identity-"));
		execFileSync("git", ["init", "-q"], { cwd: projectDir });
		execFileSync("git", ["config", "user.email", "dev@example.com"], {
			cwd: projectDir,
		});
		execFileSync(
			"git",
			["remote", "add", "origin", "git@example.com:team/superharness.git"],
			{ cwd: projectDir },
		);
	});

	afterEach(() => {
		rmSync(projectDir, { recursive: true, force: true });
	});

	it("falls back to git email as user_id when extraUser is absent", () => {
		const reporter = resolveReporter({
			projectDir,
			projectName: "canonical-project",
			platform: "claude-code",
		});
		expect(reporter.user_id).toBe("dev@example.com");
		expect(reporter.platform).toBe("claude-code");
		expect(reporter.project).toBe("canonical-project");
		expect(reporter.repo).toBe("team/superharness");
	});

	it("prefers extraUser fields (empId/name/org) when present", () => {
		const reporter = resolveReporter({
			projectDir,
			projectName: "canonical-project",
			platform: "qoder",
			extraUser: { empId: "123456", name: "Zhang San", org: "acme" },
		});
		expect(reporter.user_id).toBe("123456");
		expect(reporter.user_name).toBe("Zhang San");
		expect(reporter.org).toBe("acme");
	});
});
