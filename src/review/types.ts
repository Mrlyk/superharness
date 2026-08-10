/**
- Create Time: 2026/7/21 12:26
- Description:
  - 集中声明 reviewer 探测、调用和可用性判定所需的共享类型。
  - 统一 Provider、宿主、进程结果和探测依赖之间的数据契约。
  *
  - 输出格式：导出 TypeScript 类型和接口，不产生运行时输出。
*/
export type ReviewProviderId = "codex" | "qoder" | "claude-code";

export type ReviewResolutionChoice = "reviewer" | "author";

export type ReviewHost = ReviewProviderId | "unknown";

export interface ReviewProviderAvailability {
	id: ReviewProviderId;
	displayName: string;
	command: string;
}

export interface ReviewProcessResult {
	stdout: string;
	stderr: string;
	exitCode: number | null;
	signal: NodeJS.Signals | null;
	timedOut: boolean;
	durationMs: number;
	spawnError?: string;
}

export interface ReviewProviderInvocationRequest {
	command: string;
	args: string[];
	input: string;
	timeoutMs: number;
	cwd?: string;
	env?: NodeJS.ProcessEnv;
}

export type ReviewProviderUnavailableReason =
	| "not-installed"
	| "compatibility-probe-failed"
	| "incompatible"
	| "authentication-probe-failed"
	| "not-authenticated";

export interface ReviewProviderProbeOutcome {
	installed: boolean;
	compatible: boolean;
	authenticated: boolean;
	reason?: ReviewProviderUnavailableReason;
	detail?: string;
}

export interface ReviewProviderProbeResult extends ReviewProviderProbeOutcome {
	id: ReviewProviderId;
	available: boolean;
}

type ProviderProbeCommand = () => Promise<ReviewProcessResult>;

interface ReviewProviderProbeDependencies {
	readHelp: ProviderProbeCommand;
	readAuthStatus: ProviderProbeCommand;
}

export interface ReviewProviderDetectionDependencies {
	codex: ReviewProviderProbeDependencies;
	qoder: ReviewProviderProbeDependencies;
	claudeCode: ReviewProviderProbeDependencies;
	reportProbe?: (result: ReviewProviderProbeResult) => void;
}

export interface DetectReviewProvidersRequest {
	host: ReviewHost;
}
