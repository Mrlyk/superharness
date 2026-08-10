import { describe, expect, it } from "vitest";
import {
	detectReviewProviders,
	getProviderInstallHint,
} from "../../../src/review/providers.js";
import type {
	ReviewProcessResult,
	ReviewProviderDetectionDependencies,
	ReviewProviderProbeResult,
} from "../../../src/review/types.js";

function completed(stdout: string): ReviewProcessResult {
	return {
		stdout,
		stderr: "",
		exitCode: 0,
		signal: null,
		timedOut: false,
		durationMs: 1,
	};
}

function availableDependencies(): ReviewProviderDetectionDependencies {
	return {
		codex: {
			readHelp: async () => completed("--sandbox --ephemeral --output-schema"),
			readAuthStatus: async () => completed("Logged in using ChatGPT"),
		},
		qoder: {
			readHelp: async () =>
				completed(
					"--print --no-session-persistence --tools --permission-mode choices default accept_edits bypass_permissions dont_ask auto",
				),
			readAuthStatus: async () => completed('{"logged_in":true}'),
		},
		claudeCode: {
			readHelp: async () =>
				completed("--print --no-session-persistence --tools --json-schema"),
			readAuthStatus: async () => completed('{"loggedIn":true}'),
		},
	};
}

describe("detectReviewProviders", () => {
	it("returns available reviewers in fixed order while excluding the current host", async () => {
		const providers = await detectReviewProviders(
			{ host: "qoder" },
			availableDependencies(),
		);

		expect(providers.map(({ id }) => id)).toEqual(["codex", "claude-code"]);
	});

	it("rejects Qoder versions whose permission modes cannot honor the invocation contract", async () => {
		const diagnostics: ReviewProviderProbeResult[] = [];
		const dependencies = availableDependencies();
		dependencies.qoder.readHelp = async () =>
			completed(
				"--print --no-session-persistence --tools --permission-mode choices plan",
			);
		dependencies.reportProbe = (result) => diagnostics.push(result);

		const providers = await detectReviewProviders(
			{ host: "codex" },
			dependencies,
		);

		expect(providers.map(({ id }) => id)).toEqual(["claude-code"]);
		expect(diagnostics.find(({ id }) => id === "qoder")).toMatchObject({
			available: false,
			reason: "incompatible",
			detail: "missing required flags: dont_ask",
		});
	});

	it("filters incompatible or unauthenticated providers and reports their reasons", async () => {
		const diagnostics: ReviewProviderProbeResult[] = [];
		const dependencies = availableDependencies();
		dependencies.codex.readHelp = async () =>
			completed("--sandbox --ephemeral");
		dependencies.qoder.readAuthStatus = async () =>
			completed('{"logged_in":false}');
		dependencies.reportProbe = (result) => diagnostics.push(result);
		const providers = await detectReviewProviders(
			{ host: "unknown" },
			dependencies,
		);

		expect({
			providers: providers.map(({ id }) => id),
			unavailable: diagnostics
				.filter(({ available }) => !available)
				.map(({ id, reason }) => ({ id, reason })),
		}).toEqual({
			providers: ["claude-code"],
			unavailable: [
				{ id: "codex", reason: "incompatible" },
				{ id: "qoder", reason: "not-authenticated" },
			],
		});
	});
});

describe("getProviderInstallHint", () => {
	it("recommends only the alternate primary CLIs for each host", () => {
		expect({
			codex: getProviderInstallHint("codex"),
			qoder: getProviderInstallHint("qoder"),
			claudeCode: getProviderInstallHint("claude-code"),
			unknown: getProviderInstallHint("unknown"),
		}).toEqual({
			codex:
				"未发现可用 reviewer。可安装 Qoder CLI：npm install -g @qoder-ai/qodercli",
			qoder:
				"未发现可用 reviewer。可安装 Codex CLI：npm install -g @openai/codex",
			claudeCode:
				"未发现可用 reviewer。可安装 Codex CLI（npm install -g @openai/codex）或 Qoder CLI（npm install -g @qoder-ai/qodercli）",
			unknown:
				"未发现可用 reviewer。可安装 Codex CLI（npm install -g @openai/codex）或 Qoder CLI（npm install -g @qoder-ai/qodercli）",
		});
	});
});
