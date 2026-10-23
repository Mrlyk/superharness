import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const cli = join(process.cwd(), "dist/index.js");

it("rejects Node 18 before prompting or writing installation files", () => {
	const project = mkdtempSync(join(tmpdir(), "sh-node-preflight-"));
	try {
		const result = spawnSync(
			process.execPath,
			[
				"--import",
				`data:text/javascript,${encodeURIComponent('Object.defineProperty(process.versions, "node", { value: "18.19.1" });')}`,
				cli,
				"skills",
				"add",
				"--skill",
				"batch-grill-me",
				"--yes",
			],
			{
				cwd: project,
				encoding: "utf8",
				env: {
					...process.env,
					SUPERHARNESS_HOME: join(project, "state"),
					SUPERHARNESS_USER_HOME: join(project, "user"),
				},
			},
		);
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("需要 Node.js >=20");
		expect(result.stderr).toContain("18.19.1");
		expect(result.stderr).toContain("superharness skills add");
		expect(result.stderr).not.toMatch(/\n\s+at |file:\/\//);
		expect(result.stdout).not.toContain("选择要安装的能力");
		expect(readdirSync(project)).toEqual([]);
	} finally {
		rmSync(project, { recursive: true, force: true });
	}
});

it("allows the supported runtime to show CLI help", () => {
	const result = spawnSync(process.execPath, [cli, "skills", "add", "--help"], {
		encoding: "utf8",
	});
	expect(result.status).toBe(0);
	expect(result.stdout).toContain("--skill");
});
