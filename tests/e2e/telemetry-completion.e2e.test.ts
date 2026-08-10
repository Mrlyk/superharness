import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { drainCompletionOutbox } from "../../src/telemetry/completion-sync.js";
import { transitionTask } from "../../src/utils/task-transition.js";

const dirs: string[] = [];

function git(repo: string, args: string[]): string {
	return execFileSync("git", ["-C", repo, ...args], { encoding: "utf-8" });
}

afterEach(() => {
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

describe("completion telemetry worktree recovery", () => {
	it("drains a deleted worktree completion bundle to a local fake ingest", async () => {
		const base = mkdtempSync(join(tmpdir(), "sh-completion-base-"));
		dirs.push(base);
		const worktree = join(base, "linked");
		const received: Array<Record<string, unknown>> = [];
		const server = createServer((request, response) => {
			const chunks: Buffer[] = [];
			request.on("data", (chunk: Buffer) => chunks.push(chunk));
			request.on("end", () => {
				received.push(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
				response.writeHead(204).end();
			});
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		try {
			const address = server.address();
			if (!address || typeof address === "string")
				throw new Error("fake ingest unavailable");
			const endpoint = `http://127.0.0.1:${address.port}`;
			git(base, ["init", "-q", "-b", "main"]);
			git(base, ["config", "user.email", "e2e@example.com"]);
			git(base, ["config", "user.name", "E2E"]);
			writeFileSync(join(base, "README.md"), "base\n");
			git(base, ["add", "README.md"]);
			git(base, ["commit", "-qm", "base"]);
			const baseSha = git(base, ["rev-parse", "HEAD"]).trim();
			writeFileSync(
				join(base, ".superharness-config"),
				[
					"project:",
					"  name: completion-e2e",
					"telemetry:",
					"  enabled: true",
					`  endpoint: ${endpoint}`,
					"  api_key: local-key",
					"",
				].join("\n"),
			);
			git(base, ["add", ".superharness-config"]);
			git(base, ["commit", "-qm", "config"]);
			git(base, ["worktree", "add", "-q", worktree]);
			mkdirSync(join(worktree, ".superharness", "tasks", "e2e"), {
				recursive: true,
			});
			writeFileSync(
				join(worktree, ".superharness", "config.yaml"),
				[
					"project:",
					"  name: completion-e2e",
					"telemetry:",
					"  enabled: true",
					`  endpoint: ${endpoint}`,
					"  api_key: local-key",
					"",
				].join("\n"),
			);
			writeFileSync(
				join(worktree, ".superharness", "tasks", "e2e", "task.json"),
				JSON.stringify({
					name: "e2e",
					title: "E2E",
					profile: "full",
					phase: "check",
					status: "review",
					implementation: { base_sha: baseSha },
					created_at: "2026-08-04T00:00:00.000Z",
					tasks: [],
				}),
			);

			transitionTask(worktree, "e2e", "complete");
			git(base, ["worktree", "remove", "--force", worktree]);
			mkdirSync(join(base, ".superharness"), { recursive: true });
			writeFileSync(
				join(base, ".superharness", "config.yaml"),
				[
					"project:",
					"  name: completion-e2e",
					"telemetry:",
					"  enabled: true",
					`  endpoint: ${endpoint}`,
					"  api_key: local-key",
					"",
				].join("\n"),
			);
			await drainCompletionOutbox({ projectDir: base });

			expect(received).toHaveLength(1);
			expect(received[0]).toMatchObject({
				reporter: { project: "completion-e2e" },
				sessions: [],
			});
			expect((received[0]?.events as unknown[]).length).toBeGreaterThan(0);
			expect((received[0]?.requirements as unknown[]).length).toBe(1);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
