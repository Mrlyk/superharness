import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	drainCompletionOutbox,
	prepareCompletionBundle,
	sealCompletionBundle,
} from "../../../src/telemetry/completion-sync.js";

const roots: string[] = [];

function project(): { root: string; taskDir: string } {
	const root = mkdtempSync(join(tmpdir(), "sh-completion-outbox-"));
	roots.push(root);
	execFileSync("git", ["-C", root, "init", "-q"]);
	execFileSync("git", ["-C", root, "config", "user.email", "test@example.com"]);
	execFileSync("git", ["-C", root, "config", "user.name", "Test"]);
	writeFileSync(join(root, "README.md"), "fixture\n");
	execFileSync("git", ["-C", root, "add", "README.md"]);
	execFileSync("git", ["-C", root, "commit", "-qm", "fixture"]);
	mkdirSync(join(root, ".superharness", "tasks", "safe-task"), {
		recursive: true,
	});
	writeFileSync(
		join(root, ".superharness", "config.yaml"),
		[
			"project:",
			"  name: danger/../project",
			"telemetry:",
			"  enabled: true",
			"  endpoint: https://telemetry.example/api",
			"  api_key: runtime-only",
			"",
		].join("\n"),
	);
	const taskDir = join(root, ".superharness", "tasks", "safe-task");
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify({ name: "safe-task", phase: "check" }),
	);
	return { root, taskDir };
}

afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

function completion(root: string, taskDir: string) {
	return prepareCompletionBundle({
		projectDir: root,
		taskDir,
		taskId: "safe-task",
		projectName: "danger/../project",
		endpoint: "https://telemetry.example/api",
		platform: "codex",
		completionVersion: "2026-08-04T10:00:00.000Z",
		taskOverride: {
			phase: "complete",
			completed_at: "2026-08-04T10:00:00.000Z",
		},
		additionalTraceLines: [
			JSON.stringify({
				ts: "2026-08-04T10:00:00.000Z",
				phase: "complete",
				event: "task:transition",
				to: "complete",
			}),
		],
	});
}

function writeTelemetryConfig(
	root: string,
	input: { endpoint: string; apiKey: string; projectName?: string },
): void {
	writeFileSync(
		join(root, ".superharness", "config.yaml"),
		[
			...(input.projectName
				? ["project:", `  name: ${input.projectName}`]
				: []),
			"telemetry:",
			"  enabled: true",
			`  endpoint: ${input.endpoint}`,
			`  api_key: ${input.apiKey}`,
			"",
		].join("\n"),
	);
}

function linkedProject(input: { projectName?: string }): {
	base: string;
	origin: string;
	taskDir: string;
} {
	const { root: base } = project();
	const origin = join(base, "linked-worktree");
	execFileSync("git", ["-C", base, "worktree", "add", "-qb", "linked", origin]);
	const taskDir = join(origin, ".superharness", "tasks", "safe-task");
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(taskDir, "task.json"),
		JSON.stringify({ name: "safe-task", phase: "check" }),
	);
	writeTelemetryConfig(origin, {
		endpoint: "https://telemetry.example/api",
		apiKey: "origin-key",
		projectName: input.projectName,
	});
	writeTelemetryConfig(base, {
		endpoint: "https://telemetry.example/api",
		apiKey: "base-key",
		projectName: input.projectName,
	});
	return { base, origin, taskDir };
}

describe("prepareCompletionBundle", () => {
	it("writes a 0600 hash-named prepared bundle without credentials or source content", () => {
		const { root, taskDir } = project();
		const prepared = prepareCompletionBundle({
			projectDir: root,
			taskDir,
			taskId: "safe-task",
			projectName: "danger/../project",
			endpoint: "https://telemetry.example/api",
			platform: "codex",
			completionVersion: "2026-08-04T10:00:00.000Z",
			taskOverride: {
				phase: "complete",
				completed_at: "2026-08-04T10:00:00.000Z",
			},
			additionalTraceLines: [
				JSON.stringify({
					ts: "2026-08-04T10:00:00.000Z",
					phase: "complete",
					event: "task:transition",
					detail: "secret body",
				}),
			],
		});

		expect(prepared.preparedPath).toMatch(/[a-f0-9]{64}\.prepared\.json$/);
		expect(statSync(prepared.preparedPath).mode & 0o777).toBe(0o600);
		const raw = readFileSync(prepared.preparedPath, "utf-8");
		const bundle = JSON.parse(raw) as {
			envelope: {
				sessions: unknown[];
				events: Array<{ detail_meta?: unknown }>;
			};
		};
		expect(bundle.envelope.sessions).toEqual([]);
		expect(bundle.envelope.events[0]?.detail_meta).toBeUndefined();
		expect(raw).not.toContain("api_key");
		expect(raw).not.toContain("secret body");
	});

	it("retains a failed claim, then acknowledges only its own successful claim", async () => {
		const { root, taskDir } = project();
		const prepared = completion(root, taskDir);
		const ready = sealCompletionBundle({ preparedPath: prepared.preparedPath });
		const failed = await drainCompletionOutbox({
			projectDir: root,
			post: async () => false,
		});
		expect(failed).toMatchObject({ sent: 0, retained: 1 });
		expect(existsSync(ready)).toBe(true);
		const succeeded = await drainCompletionOutbox({
			projectDir: root,
			post: async () => true,
		});
		expect(succeeded).toMatchObject({ sent: 1, retained: 0 });
		expect(existsSync(ready)).toBe(false);

		const next = completion(root, taskDir);
		const nextReady = sealCompletionBundle({ preparedPath: next.preparedPath });
		const staleClaim = nextReady.replace(".ready.json", ".claim-1-1-dead.json");
		renameSync(nextReady, staleClaim);
		const recovered = await drainCompletionOutbox({
			projectDir: root,
			now: () => 1_000,
			leaseMs: 10,
			post: async () => true,
		});
		expect(recovered.sent).toBe(1);
		expect(existsSync(staleClaim)).toBe(false);
	});

	it.each([
		{ projectName: "canonical-project", label: "configured project name" },
		{ projectName: undefined, label: "Git common-dir fallback name" },
	])(
		"recovers $label from the base checkout after the origin worktree is removed",
		async ({ projectName }) => {
			const { base, origin, taskDir } = linkedProject({ projectName });
			const canonicalProject = projectName ?? base.split("/").at(-1);
			const prepared = prepareCompletionBundle({
				projectDir: origin,
				taskDir,
				taskId: "safe-task",
				projectName: canonicalProject as string,
				endpoint: "https://telemetry.example/api",
				platform: "codex",
				completionVersion: "2026-08-04T10:00:00.000Z",
				taskOverride: {
					phase: "complete",
					completed_at: "2026-08-04T10:00:00.000Z",
				},
				additionalTraceLines: [
					JSON.stringify({
						ts: "2026-08-04T10:00:00.000Z",
						phase: "complete",
						event: "task:transition",
						to: "complete",
					}),
				],
			});
			sealCompletionBundle({ preparedPath: prepared.preparedPath });
			rmSync(origin, { recursive: true, force: true });

			const uploadedKeys: string[] = [];
			const result = await drainCompletionOutbox({
				projectDir: base,
				post: async (config) => {
					uploadedKeys.push(config.apiKey);
					return true;
				},
			});

			expect(result).toMatchObject({ sent: 1, retained: 0 });
			expect(uploadedKeys).toEqual(["base-key"]);
		},
	);

	it("retains distinct project, endpoint, origin and version diagnostics", async () => {
		const { root, taskDir } = project();
		const prepared = completion(root, taskDir);
		sealCompletionBundle({ preparedPath: prepared.preparedPath });
		writeTelemetryConfig(root, {
			endpoint: "https://different.example/api",
			apiKey: "runtime-only",
			projectName: "another-project",
		});

		const mismatch = await drainCompletionOutbox({ projectDir: root });
		expect(mismatch.diagnostics).toContain(
			"completion outbox retained: project-mismatch (1)",
		);
		expect(mismatch.diagnostics).toContain(
			"completion outbox retained: endpoint-mismatch (1)",
		);

		const second = project();
		completion(second.root, second.taskDir);
		const unconfirmed = await drainCompletionOutbox({
			projectDir: second.root,
		});
		expect(unconfirmed.diagnostics).toContain(
			"completion outbox retained: version-unconfirmed (1)",
		);

		const linked = linkedProject({ projectName: "canonical-project" });
		const missingOrigin = prepareCompletionBundle({
			projectDir: linked.origin,
			taskDir: linked.taskDir,
			taskId: "safe-task",
			projectName: "canonical-project",
			endpoint: "https://telemetry.example/api",
			platform: "codex",
			completionVersion: "2026-08-04T10:00:00.000Z",
			taskOverride: {
				phase: "complete",
				completed_at: "2026-08-04T10:00:00.000Z",
			},
		});
		rmSync(linked.origin, { recursive: true, force: true });
		const missing = await drainCompletionOutbox({ projectDir: linked.base });
		expect(existsSync(missingOrigin.preparedPath)).toBe(true);
		expect(missing.diagnostics).toContain(
			"completion outbox retained: origin-missing (1)",
		);
	});
});
