/**
- Create Time: 2026/7/21 12:26
- Description:
  - 注册并探测 Codex、Qoder CLI 和 Claude Code reviewer。
  - 校验安装、参数兼容性和认证状态，并排除当前宿主。
  *
  - 输出格式：返回有序的 ReviewProviderAvailability 数组或对应的安装提示。
*/
import { invokeReviewProvider } from "./process.js";
import type {
	DetectReviewProvidersRequest,
	ReviewHost,
	ReviewProcessResult,
	ReviewProviderAvailability,
	ReviewProviderDetectionDependencies,
	ReviewProviderProbeOutcome,
} from "./types.js";

interface ProviderDefinition extends ReviewProviderAvailability {
	dependencies: keyof Pick<
		ReviewProviderDetectionDependencies,
		"codex" | "qoder" | "claudeCode"
	>;
	requiredFlags: string[];
	isAuthenticated: (result: ReviewProcessResult) => boolean | null;
}

const PROVIDERS: ProviderDefinition[] = [
	{
		id: "codex",
		displayName: "Codex",
		command: "codex",
		dependencies: "codex",
		requiredFlags: ["--sandbox", "--ephemeral", "--output-schema"],
		isAuthenticated: (result) => result.exitCode === 0,
	},
	{
		id: "qoder",
		displayName: "Qoder CLI",
		command: "qodercli",
		dependencies: "qoder",
		requiredFlags: [
			"--print",
			"--no-session-persistence",
			"--tools",
			"--permission-mode",
			"dont_ask",
		],
		isAuthenticated: (result) => readBoolean(result.stdout, "logged_in"),
	},
	{
		id: "claude-code",
		displayName: "Claude Code",
		command: "claude",
		dependencies: "claudeCode",
		requiredFlags: [
			"--print",
			"--no-session-persistence",
			"--tools",
			"--json-schema",
		],
		isAuthenticated: (result) => readBoolean(result.stdout, "loggedIn"),
	},
];

const CODEX_INSTALL = "Codex CLI：npm install -g @openai/codex";
const QODER_INSTALL = "Qoder CLI：npm install -g @qoder-ai/qodercli";
const PROBE_TIMEOUT_MS = 5_000;

function runProbe(
	command: string,
	args: string[],
): Promise<ReviewProcessResult> {
	return invokeReviewProvider({
		command,
		args,
		input: "",
		timeoutMs: PROBE_TIMEOUT_MS,
	});
}

const defaultDetectionDependencies: ReviewProviderDetectionDependencies = {
	codex: {
		readHelp: () => runProbe("codex", ["exec", "--help"]),
		readAuthStatus: () => runProbe("codex", ["login", "status"]),
	},
	qoder: {
		readHelp: () =>
			runProbe("qodercli", [
				"--permission-mode",
				"dont_ask",
				"--tools",
				"Read",
				"--print",
				"--no-session-persistence",
				"--help",
			]),
		readAuthStatus: () => runProbe("qodercli", ["status", "-o", "json"]),
	},
	claudeCode: {
		readHelp: () => runProbe("claude", ["--help"]),
		readAuthStatus: () => runProbe("claude", ["auth", "status"]),
	},
};

export function getProviderInstallHint(host: ReviewHost): string {
	if (host === "codex") {
		return `未发现可用 reviewer。可安装 ${QODER_INSTALL}`;
	}
	if (host === "qoder") {
		return `未发现可用 reviewer。可安装 ${CODEX_INSTALL}`;
	}
	return "未发现可用 reviewer。可安装 Codex CLI（npm install -g @openai/codex）或 Qoder CLI（npm install -g @qoder-ai/qodercli）";
}

function readBoolean(output: string, key: string): boolean | null {
	try {
		const value = JSON.parse(output) as Record<string, unknown>;
		return typeof value[key] === "boolean" ? value[key] : null;
	} catch {
		return null;
	}
}

async function probeProvider(
	provider: ProviderDefinition,
	dependencies: ReviewProviderDetectionDependencies,
): Promise<ReviewProviderProbeOutcome> {
	const probe = dependencies[provider.dependencies];
	const help = await probe.readHelp();
	if (help.spawnError) {
		return {
			installed: false,
			compatible: false,
			authenticated: false,
			reason: "not-installed",
			detail: help.spawnError,
		};
	}
	if (help.timedOut || help.exitCode !== 0) {
		return {
			installed: true,
			compatible: false,
			authenticated: false,
			reason: "compatibility-probe-failed",
			detail: help.stderr,
		};
	}

	const helpOutput = `${help.stdout}\n${help.stderr}`;
	const missingFlags = provider.requiredFlags.filter(
		(flag) => !helpOutput.includes(flag),
	);
	if (missingFlags.length > 0) {
		return {
			installed: true,
			compatible: false,
			authenticated: false,
			reason: "incompatible",
			detail: `missing required flags: ${missingFlags.join(", ")}`,
		};
	}

	const auth = await probe.readAuthStatus();
	if (auth.spawnError || auth.timedOut || auth.exitCode !== 0) {
		return {
			installed: true,
			compatible: true,
			authenticated: false,
			reason: "not-authenticated",
			detail: auth.spawnError ?? auth.stderr,
		};
	}
	const authenticated = provider.isAuthenticated(auth);
	if (authenticated === null) {
		return {
			installed: true,
			compatible: true,
			authenticated: false,
			reason: "authentication-probe-failed",
			detail: "authentication status was not parseable",
		};
	}
	return authenticated
		? { installed: true, compatible: true, authenticated: true }
		: {
				installed: true,
				compatible: true,
				authenticated: false,
				reason: "not-authenticated",
			};
}

export async function detectReviewProviders(
	request: DetectReviewProvidersRequest,
	dependencies: ReviewProviderDetectionDependencies = defaultDetectionDependencies,
): Promise<ReviewProviderAvailability[]> {
	const available: ReviewProviderAvailability[] = [];

	for (const provider of PROVIDERS) {
		if (provider.id === request.host) continue;
		const outcome = await probeProvider(provider, dependencies);
		const providerAvailable = outcome.authenticated;
		dependencies.reportProbe?.({
			id: provider.id,
			...outcome,
			available: providerAvailable,
		});
		if (providerAvailable) {
			available.push(toAvailability(provider));
		}
	}

	return available;
}

function toAvailability(
	provider: ProviderDefinition,
): ReviewProviderAvailability {
	const { id, displayName, command } = provider;
	return { id, displayName, command };
}
