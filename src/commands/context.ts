import { readFileSync } from "node:fs";
import { Command } from "commander";
import { TOOLKIT_PLATFORMS, type ToolkitPlatform } from "../toolkit/catalog.js";
import { runtimeHook } from "../toolkit/runtime-context.js";
import { defaultContext } from "../toolkit/state.js";

// Local context only: no usage records, network calls, or background processes.
export function createContextCommand(): Command {
	return new Command("context")
		.description("向宿主提供本地项目规范和已安装技能指引")
		.requiredOption("--platform <platform>")
		.action((options: { platform: string }) => {
			try {
				if (!TOOLKIT_PLATFORMS.some((host) => host === options.platform))
					return;
				const payload = JSON.parse(readFileSync(0, "utf8"));
				if (!payload || typeof payload !== "object" || Array.isArray(payload))
					return;
				const additionalContext = runtimeHook(defaultContext("project"), {
					platform: options.platform as ToolkitPlatform,
					payload,
				});
				if (additionalContext)
					console.log(
						JSON.stringify(
							options.platform === "cursor"
								? { additional_context: additionalContext }
								: {
										hookSpecificOutput: {
											hookEventName: String(
												payload.hook_event_name || "UserPromptSubmit",
											),
											additionalContext,
										},
									},
						),
					);
			} catch {
				// A missing or invalid project context must not block the host session.
			}
		});
}
