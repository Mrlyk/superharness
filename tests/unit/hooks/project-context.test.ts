import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { getProjectDir } from "../../../src/hooks/shared.js";

const roots: string[] = [];
afterEach(() => {
	vi.unstubAllEnvs();
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});
it("does not treat user-level knowledge as the root of an unrelated repository", () => {
	const user = mkdtempSync(join(tmpdir(), "sh-context-"));
	roots.push(user);
	const repository = join(user, "work/repo");
	mkdirSync(join(repository, ".git"), { recursive: true });
	mkdirSync(join(repository, "src"));
	mkdirSync(join(user, ".superharness"));
	vi.stubEnv("SUPERHARNESS_USER_HOME", user);
	expect(getProjectDir({ cwd: join(repository, "src") })).toBe(repository);
});
