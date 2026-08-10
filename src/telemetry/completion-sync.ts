import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { resolveGitCommonDirectory } from "../utils/task-store.js";
import { type TelemetryConfig, loadTelemetryConfig } from "./config.js";
import { resolveReporter } from "./identity.js";
import { collectRequirementSnapshot } from "./snapshot.js";
import { readTaskTraceRecords } from "./trace-reader.js";
import { type IngestEnvelope, postIngest } from "./wire.js";

const SCHEMA = "completion-outbox/v1";
const DEFAULT_LEASE_MS = 10 * 60 * 1000;

export interface CompletionBundle {
	schema: typeof SCHEMA;
	identity: string;
	originProjectDir: string;
	commonDir: string;
	endpoint: string;
	projectName: string;
	taskId: string;
	completionVersion: string;
	platform: string;
	envelope: IngestEnvelope;
}

export function resolveCompletionPlatform(input: {
	platform?: string;
	platforms?: string[];
	env?: NodeJS.ProcessEnv;
}): string {
	const env = input.env ?? process.env;
	if (env.SUPERHARNESS_PLATFORM) return env.SUPERHARNESS_PLATFORM;
	if (env.CODEX_THREAD_ID) return "codex";
	if (env.CLAUDE_PROJECT_DIR) return "claude-code";
	if (input.platform) return input.platform;
	if (input.platforms?.length === 1) return input.platforms[0] as string;
	return "superharness-cli";
}

function identityOf(input: {
	projectName: string;
	taskId: string;
	completionVersion: string;
	endpoint: string;
}): string {
	return createHash("sha256")
		.update(
			`${input.projectName}\0${input.taskId}\0${input.completionVersion}\0${input.endpoint}`,
		)
		.digest("hex");
}

function outboxDir(commonDir: string): string {
	return join(commonDir, "superharness", "telemetry-outbox");
}

function bundlePath(
	commonDir: string,
	identity: string,
	state: string,
): string {
	return join(outboxDir(commonDir), `${identity}.${state}.json`);
}

export function prepareCompletionBundle(input: {
	projectDir: string;
	taskDir: string;
	taskId: string;
	projectName: string;
	endpoint: string;
	platform: string;
	completionVersion: string;
	taskOverride?: { phase?: string; completed_at?: string };
	additionalTraceLines?: string[];
}): { preparedPath: string; dispatch: { commonDir: string } } {
	const commonDir = resolveGitCommonDirectory(input.projectDir);
	const identity = identityOf(input);
	const requirement = collectRequirementSnapshot({
		projectDir: input.projectDir,
		taskDir: input.taskDir,
		taskOverride: input.taskOverride,
		additionalTraceEvents: (input.additionalTraceLines ?? []).flatMap(
			(line) => {
				try {
					return [
						JSON.parse(line) as { ts: string; phase: string; event: string },
					];
				} catch {
					return [];
				}
			},
		),
	});
	if (!requirement) throw new Error("completion requirement unavailable");
	const bundle: CompletionBundle = {
		schema: SCHEMA,
		identity,
		originProjectDir: input.projectDir,
		commonDir,
		endpoint: input.endpoint,
		projectName: input.projectName,
		taskId: input.taskId,
		completionVersion: input.completionVersion,
		platform: input.platform,
		envelope: {
			reporter: resolveReporter({
				projectDir: input.projectDir,
				projectName: input.projectName,
				platform: input.platform,
			}),
			events: readTaskTraceRecords({
				projectDir: input.projectDir,
				projectName: input.projectName,
				taskId: input.taskId,
				additionalLines: input.additionalTraceLines,
			}),
			sessions: [],
			requirements: [requirement],
		},
	};
	mkdirSync(outboxDir(commonDir), { recursive: true, mode: 0o700 });
	const preparedPath = bundlePath(commonDir, identity, "prepared");
	const temp = `${preparedPath}.${process.pid}.${randomUUID()}.tmp`;
	writeFileSync(temp, `${JSON.stringify(bundle)}\n`, { mode: 0o600 });
	renameSync(temp, preparedPath);
	return { preparedPath, dispatch: { commonDir } };
}

export function sealCompletionBundle(input: { preparedPath: string }): string {
	const readyPath = input.preparedPath.replace(
		/\.prepared\.json$/,
		".ready.json",
	);
	renameSync(input.preparedPath, readyPath);
	return readyPath;
}

function parseBundle(path: string): CompletionBundle | null {
	try {
		const value = JSON.parse(readFileSync(path, "utf-8")) as CompletionBundle;
		return value.schema === SCHEMA ? value : null;
	} catch {
		return null;
	}
}

function configFor(
	bundle: CompletionBundle,
	fallbackDir: string,
): { config: TelemetryConfig | null; reasons: string[] } {
	const reasons = new Set<string>();
	for (const projectDir of [bundle.originProjectDir, fallbackDir]) {
		if (!existsSync(projectDir)) continue;
		const config = loadTelemetryConfig(projectDir);
		if (!config) continue;
		const projectMatches = config.projectName === bundle.projectName;
		const endpointMatches = config.endpoint === bundle.endpoint;
		if (projectMatches && endpointMatches) return { config, reasons: [] };
		if (!projectMatches) reasons.add("project-mismatch");
		if (!endpointMatches) reasons.add("endpoint-mismatch");
	}
	return {
		config: null,
		reasons: reasons.size > 0 ? [...reasons] : ["config-unavailable"],
	};
}

function confirmedPrepared(bundle: CompletionBundle): string | null {
	if (!existsSync(bundle.originProjectDir)) return "origin-missing";
	try {
		const task = JSON.parse(
			readFileSync(
				join(
					bundle.originProjectDir,
					".superharness",
					"tasks",
					bundle.taskId,
					"task.json",
				),
				"utf-8",
			),
		) as { phase?: string; completed_at?: string };
		if (
			task.phase === "complete" &&
			task.completed_at === bundle.completionVersion
		)
			return null;
	} catch {}
	try {
		const trace = readFileSync(
			join(
				bundle.originProjectDir,
				".superharness",
				"tasks",
				bundle.taskId,
				"trace.jsonl",
			),
			"utf-8",
		);
		if (
			trace.split("\n").some((line) => {
				try {
					const e = JSON.parse(line) as { ts?: string; to?: string };
					return e.ts === bundle.completionVersion && e.to === "complete";
				} catch {
					return false;
				}
			})
		)
			return null;
	} catch {}
	return "version-unconfirmed";
}

function diagnostics(counts: Map<string, number>): string[] {
	return [...counts.entries()].map(
		([reason, count]) => `completion outbox retained: ${reason} (${count})`,
	);
}

export async function drainCompletionOutbox(input: {
	projectDir: string;
	platform?: string;
	now?: () => number;
	leaseMs?: number;
	post?: (
		config: TelemetryConfig,
		envelope: IngestEnvelope,
	) => Promise<boolean>;
}): Promise<{
	sent: number;
	retained: number;
	skipped: number;
	diagnostics: string[];
}> {
	let commonDir: string;
	try {
		commonDir = resolveGitCommonDirectory(input.projectDir);
	} catch {
		return { sent: 0, retained: 0, skipped: 0, diagnostics: [] };
	}
	const dir = outboxDir(commonDir);
	if (!existsSync(dir))
		return { sent: 0, retained: 0, skipped: 0, diagnostics: [] };
	const now = input.now ?? Date.now;
	const leaseMs = input.leaseMs ?? DEFAULT_LEASE_MS;
	const reasons = new Map<string, number>();
	const retain = (reason: string) =>
		reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
	const fallbackDir = dirname(commonDir);
	for (const name of readdirSync(dir)) {
		const match = name.match(/^([a-f0-9]{64})\.claim-(\d+)-[^.]+\.json$/);
		if (!match || now() - Number(match[2]) <= leaseMs) continue;
		const claim = join(dir, name);
		const ready = bundlePath(commonDir, match[1] as string, "ready");
		try {
			if (existsSync(ready)) rmSync(claim, { force: true });
			else renameSync(claim, ready);
		} catch {
			retain("stale-claim-recovery-failed");
		}
	}
	let sent = 0;
	let retained = 0;
	let skipped = 0;
	for (const name of readdirSync(dir)) {
		if (name.endsWith(".prepared.json")) {
			const path = join(dir, name);
			const bundle = parseBundle(path);
			const reason = bundle ? confirmedPrepared(bundle) : "invalid-bundle";
			if (!reason) {
				try {
					sealCompletionBundle({ preparedPath: path });
				} catch {
					retain("seal-failed");
					retained++;
				}
			} else {
				retain(reason);
				retained++;
			}
			continue;
		}
		const match = name.match(/^([a-f0-9]{64})\.ready\.json$/);
		if (!match) continue;
		const ready = join(dir, name);
		const claim = bundlePath(
			commonDir,
			match[1] as string,
			`claim-${now()}-${process.pid}-${randomUUID()}`,
		);
		try {
			renameSync(ready, claim);
		} catch {
			skipped++;
			continue;
		}
		const bundle = parseBundle(claim);
		const resolved = bundle ? configFor(bundle, fallbackDir) : null;
		if (!bundle || !resolved?.config) {
			for (const reason of bundle
				? (resolved?.reasons ?? ["config-unavailable"])
				: ["invalid-bundle"])
				retain(reason);
			retained++;
			if (!existsSync(ready)) renameSync(claim, ready);
			else rmSync(claim, { force: true });
			continue;
		}
		const ok = await (input.post ?? postIngest)(
			resolved.config,
			bundle.envelope,
		);
		if (ok) {
			rmSync(claim, { force: true });
			sent++;
		} else {
			retained++;
			retain("upload-failed");
			if (!existsSync(ready)) renameSync(claim, ready);
			else rmSync(claim, { force: true });
		}
	}
	return { sent, retained, skipped, diagnostics: diagnostics(reasons) };
}

export function spawnCompletionWorker(input: {
	projectDir: string;
	platform?: string;
}): void {
	spawn(
		process.execPath,
		[
			join(
				dirname(new URL(import.meta.url).pathname),
				"../internal/telemetry-completion.js",
			),
			input.projectDir,
			input.platform ?? "superharness-cli",
		],
		{ detached: true, stdio: "ignore" },
	).unref();
}
