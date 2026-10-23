import {
	buildLearnNudge,
	recordUserPromptObservation,
} from "./learn-observe.js";
import {
	adaptForPlatform,
	detectHookHost,
	getProjectDir,
	hooksDisabled,
	readStdinJson,
	shouldYieldToCursor,
} from "./shared.js";

export function buildOutput(context: string) {
	return {
		hookSpecificOutput: {
			hookEventName: "UserPromptSubmit" as const,
			additionalContext: context,
		},
	};
}

export function composeTurnContext(
	projectDir: string,
	promptRef?: string,
): string {
	const refContext = promptRef
		? `[LEARN PROMPT REF] 当前 user:prompt 的 ref 为 ${promptRef}。若本轮产生 learn:signal，必须写入同一 ref。`
		: "";
	return [refContext, buildLearnNudge(projectDir)].filter(Boolean).join("\n");
}

function stringValue(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function main(): void {
	try {
		if (hooksDisabled()) return;
		const scriptPath = process.argv[1] || "";
		if (shouldYieldToCursor(scriptPath, process.env)) return;
		const input = readStdinJson();
		if (!input) return;
		const projectDir = getProjectDir(input);
		const promptRef = recordUserPromptObservation({
			projectDir,
			prompt: stringValue(input.prompt) ?? "",
		});
		if (detectHookHost(scriptPath) === "cursor") return;
		const context = composeTurnContext(projectDir, promptRef ?? undefined);
		if (context) {
			process.stdout.write(
				JSON.stringify(buildOutput(adaptForPlatform(context))),
			);
		}
	} catch {
		// The Runtime Event Bridge is fail-open.
	}
}

if (
	process.env.VITEST !== "true" &&
	/[/\\]user-prompt-submit\.(js|ts)$/.test(process.argv[1] || "")
)
	main();
