import { Command } from "commander";
import { runTelemetrySync } from "../telemetry/sync.js";

interface TelemetrySyncOptions {
	platform: string;
	transcript?: string;
	session?: string;
}

const syncCommand = new Command("sync")
	.description(
		"前台执行一次 telemetry 同步（cursor 增量 + 会话解析 + 快照检测 + 上报）",
	)
	.requiredOption(
		"--platform <platform>",
		"上报平台标识（claude-code | codex | qoder）",
	)
	.option("--transcript <path>", "会话 transcript / rollout 文件路径")
	.option("--session <id>", "会话 id")
	.action(async (options: TelemetrySyncOptions) => {
		const outcome = await runTelemetrySync({
			projectDir: process.cwd(),
			platform: options.platform,
			session: {
				sessionId: options.session,
				transcriptPath: options.transcript,
			},
		});
		console.log(JSON.stringify(outcome));
		process.exitCode = outcome.ok ? 0 : 1;
	});

export const telemetryCommand = new Command("telemetry")
	.description("telemetry 采集与上报相关命令")
	.addCommand(syncCommand);
