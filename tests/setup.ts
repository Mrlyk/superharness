import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import { fakeNpmPath } from "./helpers/tool-environment.js";
let root = "";
let prior: NodeJS.ProcessEnv;
beforeEach(() => {
	prior = { ...process.env };
	root = mkdtempSync(join(tmpdir(), "sh-test-home-"));
	process.env.SUPERHARNESS_HOME = join(root, "state");
	process.env.SUPERHARNESS_USER_HOME = join(root, "user");
	process.env.PATH = fakeNpmPath(root);
});
afterEach(() => {
	for (const key of ["SUPERHARNESS_HOME", "SUPERHARNESS_USER_HOME", "PATH"]) {
		if (prior[key] === undefined) delete process.env[key];
		else process.env[key] = prior[key];
	}
	rmSync(root, { recursive: true, force: true });
});
