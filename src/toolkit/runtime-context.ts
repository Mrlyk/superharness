import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { recordUserPromptObservation } from "../hooks/learn-observe.js";
import { buildContext } from "../hooks/session-start.js";
import { composeTurnContext } from "../hooks/user-prompt-submit.js";
import { ensureRuntimeGitignore } from "../utils/fs.js";
import { resolveWorkingContext } from "../utils/project-context.js";
import { rewriteSkillRefs } from "../utils/skill-refs.js";
import { resolvePrimaryWorktree } from "../utils/worktree-layout.js";
import type { ToolkitPlatform } from "./catalog.js";
import { claimPromptEvent } from "./runtime-event.js";
import { type InstallContext, readManifest, skillAssetPaths } from "./state.js";

function installedGuide(context: InstallContext, platform: ToolkitPlatform) {
	const selected = new Map<
		string,
		{ name: string; policy: string; description: string }
	>();
	for (const scope of ["global", "project"] as const) {
		const scoped = { ...context, scope };
		for (const skill of readManifest(scoped).skills.filter(
			(item) => item.platform === platform,
		)) {
			const path = join(skillAssetPaths(scoped, skill)[0], "SKILL.md");
			if (!existsSync(path)) continue;
			const text = readFileSync(path, "utf8");
			const meta = parse(
				text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || "{}",
			);
			selected.set(skill.name, {
				name: String(meta.name || skill.name),
				policy: String(
					meta.activation?.policy ||
						(meta["disable-model-invocation"] ? "explicit-only" : "agent-auto"),
				),
				description: String(meta.description || "").replaceAll("\n", " "),
			});
		}
	}
	return selected;
}

function claim(context: InstallContext, key: string): boolean {
	const directory = join(context.stateDir, "runtime-sessions");
	mkdirSync(directory, { recursive: true });
	try {
		writeFileSync(
			join(directory, createHash("sha256").update(key).digest("hex")),
			"",
			{ flag: "wx", mode: 0o600 },
		);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
		throw error;
	}
}

function legacyRuntime(projectDir: string, platform: ToolkitPlatform): boolean {
	const host = platform === "claude-code" ? "claude" : platform;
	const path = join(
		projectDir,
		`.${host}`,
		platform === "codex" || platform === "cursor"
			? "hooks.json"
			: "settings.json",
	);
	if (!existsSync(path)) return false;
	return /hooks\/(session-start|qoder-user-prompt-submit|user-prompt-submit)\.js/.test(
		readFileSync(path, "utf8"),
	);
}

/** One host response combines capability discovery, repository rules and learning context. */
export function runtimeHook(
	installation: InstallContext,
	input: { platform: ToolkitPlatform; payload: Record<string, unknown> },
) {
	if (process.env.SUPERHARNESS_HOOKS === "0") return "";
	const { payload, platform } = input;
	const working = resolveWorkingContext(payload);
	const context = { ...installation, projectDir: working.projectDir };
	if (legacyRuntime(context.projectDir, platform)) return "";
	const event = String(payload.hook_event_name || payload.event || "");
	if (
		![
			"SessionStart",
			"sessionStart",
			"UserPromptSubmit",
			"beforeSubmitPrompt",
		].includes(event)
	)
		return "";
	const selected = installedGuide(context, platform);
	if (!selected.size) return "";
	const session = String(payload.session_id || payload.conversation_id || "");
	const turn = String(payload.turn_id || "");
	if (
		session &&
		turn &&
		!claim(context, `${platform}:${session}:${event}:${turn}`)
	)
		return "";
	const sections: string[] = [];
	const start = event === "SessionStart" || event === "sessionStart";
	if (
		!start &&
		session &&
		!turn &&
		!claimPromptEvent(
			context,
			JSON.stringify([
				platform,
				session,
				event,
				context.projectDir,
				payload.prompt,
				payload.transcript_path,
			]),
		)
	)
		return "";
	const source = String(payload.source || "startup");
	const includeGuide =
		!session ||
		claim(
			context,
			`${platform}:${session}:${context.projectDir}:guide:${start && source !== "startup" ? `${source}:${turn || payload.timestamp || Date.now()}` : "startup"}`,
		);
	const learn = selected.has("learn") && platform !== "cursor";
	if (includeGuide) {
		const guide = `# Superharness\n\nUse the installed capabilities below when their descriptions match. When an agent-auto capability matches, read its instructions and check eligibility; explicit-only requires the user's request; suggest-only requires user agreement. Loading a skill does not authorize unrelated writes, publication or deployment. Read the selected SKILL.md before acting.\n\n| Capability | Policy | Purpose |\n| --- | --- | --- |\n${[...selected.values()].map((skill) => `| ${skill.name} | ${skill.policy} | ${skill.description.replaceAll("|", "\\|")} |`).join("\n")}\n\nProject data root: ${context.projectDir}. Task, knowledge and project conventions belong to the working project, independent of skill installation. For multiple repositories, keep each repository's conventions scoped to its files and use the task's repositories mapping.\n`;
		sections.push(buildContext(context.projectDir, { guide, learn }));
		const roots = [...working.roots];
		try {
			roots.push(resolvePrimaryWorktree(context.projectDir));
		} catch {
			/* Non-Git workspaces are supported. */
		}
		for (const root of new Set(roots)) {
			if (root === context.projectDir) continue;
			const rules = buildContext(root, { guide: "", learn: false });
			if (rules) sections.push(`Repository conventions (${root}):\n${rules}`);
		}
	}
	if (learn && !start) {
		if (
			typeof payload.prompt === "string" &&
			payload.prompt.trim() &&
			context.projectDir !== context.userDir
		) {
			const directory = join(context.projectDir, ".superharness");
			mkdirSync(directory, { recursive: true });
			ensureRuntimeGitignore(directory);
		}
		const promptRef = recordUserPromptObservation({
			projectDir: context.projectDir,
			prompt: typeof payload.prompt === "string" ? payload.prompt : "",
		});
		sections.push(
			composeTurnContext(context.projectDir, promptRef || undefined),
		);
	}
	return rewriteSkillRefs(sections.filter(Boolean).join("\n\n"));
}
