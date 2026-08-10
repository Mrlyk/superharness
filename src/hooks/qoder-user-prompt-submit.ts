import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	unlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { recordUserPromptObservation } from "./learn-observe.js";
import { buildContext } from "./session-start.js";
import {
	adaptForPlatform,
	getProjectDir,
	hooksDisabled,
	readStdinJson,
} from "./shared.js";
import { composeTurnContext } from "./user-prompt-submit.js";

interface HookOutput {
	hookSpecificOutput: {
		hookEventName: "UserPromptSubmit";
		additionalContext: string;
	};
}

function sanitizeSessionId(sessionId: string): string {
	return sessionId.replace(/[^a-zA-Z0-9_-]/g, "");
}

export function getSessionId(input: Record<string, unknown>): string | null {
	if (typeof input.session_id !== "string") return null;
	const sessionId = sanitizeSessionId(input.session_id);
	return sessionId || null;
}

export function getStateDir(): string {
	return (
		process.env.SUPERHARNESS_STATE_DIR ||
		join(homedir(), ".superharness", "state")
	);
}

export function getSessionMarkerPath(sessionId: string): string {
	return join(
		getStateDir(),
		`${sanitizeSessionId(sessionId)}.qoder-prompt-injected`,
	);
}

export function hasInjectedSession(sessionId: string | null): boolean {
	if (!sessionId) return false;
	return existsSync(getSessionMarkerPath(sessionId));
}

export function markSessionInjected(sessionId: string | null): void {
	if (!sessionId) return;
	const stateDir = getStateDir();
	mkdirSync(stateDir, { recursive: true });
	writeFileSync(getSessionMarkerPath(sessionId), new Date().toISOString());
}

export function claimSessionInjection(sessionId: string | null): boolean {
	if (!sessionId) return true;
	const stateDir = getStateDir();
	const markerPath = getSessionMarkerPath(sessionId);
	mkdirSync(stateDir, { recursive: true });

	let fd: number | null = null;
	try {
		fd = openSync(markerPath, "wx");
		writeSync(fd, new Date().toISOString());
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") {
			return false;
		}
		if (fd !== null) {
			try {
				closeSync(fd);
			} catch {}
			fd = null;
			try {
				unlinkSync(markerPath);
			} catch {}
		}
		throw error;
	} finally {
		if (fd !== null) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
}

export function rollbackSessionInjection(sessionId: string | null): void {
	if (!sessionId) return;
	try {
		unlinkSync(getSessionMarkerPath(sessionId));
	} catch {}
}

function joinSections(sections: string[]): string {
	return sections.filter(Boolean).join("\n\n");
}

function composeAdditionalContext(
	projectDir: string,
	includeFullContext: boolean,
	promptRef?: string,
): string {
	const turnContext = composeTurnContext(projectDir, promptRef);
	if (!includeFullContext) {
		return turnContext;
	}
	return joinSections([buildContext(projectDir), turnContext]);
}

export function buildAdditionalContext(
	projectDir: string,
	input: Record<string, unknown>,
): string {
	const sessionId = getSessionId(input);
	return composeAdditionalContext(projectDir, !hasInjectedSession(sessionId));
}

export function buildOutput(additionalContext: string): HookOutput {
	return {
		hookSpecificOutput: {
			hookEventName: "UserPromptSubmit",
			additionalContext,
		},
	};
}

function writeStdoutSync(content: string): void {
	writeSync(1, content);
}

interface RunHookOptions {
	write?: (content: string) => void;
}

function rollbackIfClaimed(
	claimedSession: boolean,
	sessionId: string | null,
): void {
	if (claimedSession) {
		rollbackSessionInjection(sessionId);
	}
}

export function runHook(
	input: Record<string, unknown> | null,
	options?: RunHookOptions,
): void {
	let sessionId: string | null = null;
	let claimedSession = false;
	try {
		if (!input) return;
		const projectDir = getProjectDir(input);
		const promptRef = recordUserPromptObservation({
			projectDir,
			prompt: (input.prompt as string) || "",
			transcriptPath:
				typeof input.transcript_path === "string"
					? input.transcript_path
					: undefined,
		});
		sessionId = getSessionId(input);
		claimedSession = claimSessionInjection(sessionId);
		const additionalContext = joinSections([
			composeAdditionalContext(
				projectDir,
				claimedSession,
				promptRef ?? undefined,
			),
		]);
		if (!additionalContext) {
			rollbackIfClaimed(claimedSession, sessionId);
			return;
		}
		try {
			(options?.write || writeStdoutSync)(
				JSON.stringify(buildOutput(adaptForPlatform(additionalContext))),
			);
		} catch {
			rollbackIfClaimed(claimedSession, sessionId);
		}
	} catch {
		rollbackIfClaimed(claimedSession, sessionId);
		return;
	}
}

function main(): void {
	try {
		if (hooksDisabled()) process.exit(0);
		runHook(readStdinJson());
	} catch {
		process.exit(0);
	}
}

if (process.env.VITEST !== "true") {
	main();
}
