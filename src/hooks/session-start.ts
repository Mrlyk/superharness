/**
 * Claude Code 的 SessionStart hook。
 * 把 .superharness/spec/ 的内容 + 任务状态注入 AI 会话上下文。
 *
 * 输出格式：向 stdout 输出带 hookSpecificOutput.additionalContext 的 JSON
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { learnDisabled } from "./learn-observe.js";
import {
	adaptForPlatform,
	detectHookHost,
	getProjectDir,
	hooksDisabled,
	shouldYieldToCursor,
} from "./shared.js";

/** 主 agent 在场识别学习信号，并按离散行为锚点写入项目级 trace。 */
export const LEARN_RULES = `<learn-rules>
会话中识别到下列学习信号时，立即向项目级 .superharness/trace.jsonl 追加一行 JSON。不要打断当前任务，也不要向用户播报记录动作：

1. correction — 用户纠正或澄清了你的回答、方案或默认做法
2. conflict — 用户说法与 codebase 事实冲突，或你的认知与 codebase 冲突已核实
3. convention — 浮现了 codebase 读不出的项目规范、约定或决策

每轮 UserPromptSubmit 会注入 [LEARN PROMPT REF]，它与项目 trace 中当前 user:prompt 的 ref 相同。learn:signal 必须复用该 ref，供总结器关联原始上下文。

单行格式：
{"ts":"<ISO时间>","event":"learn:signal","signal_type":"correction|conflict|convention","detail":"<一句话中文摘要>","confidence":<0.3|0.5|0.7|0.9>,"ref":"<对应 user:prompt 的 ref>"}

confidence 只能取四档离散锚点：
- 0.3 疑似信号，尚无明确证据
- 0.5 单次明确的纠正或澄清
- 0.7 同类问题第二次被纠正，或与 codebase 的冲突已核实
- 0.9 用户明确说「记住」「以后都这样」「这是规范」

0.9 级信号写完后，直接调用 superharness:learn 当场沉淀，不等触发门。
</learn-rules>`;

interface HookOutput {
	hookSpecificOutput: {
		hookEventName: "SessionStart";
		additionalContext: string;
	};
}

function readFileOrNull(path: string): string | null {
	try {
		return readFileSync(path, "utf-8");
	} catch {
		return null;
	}
}

function collectIndexFiles(specDir: string): string[] {
	const results: string[] = [];

	// 只注入 index 文件（描述具体 spec 文件路径），避免撑爆 context
	function walk(dir: string): void {
		if (!existsSync(dir)) return;
		for (const entry of readdirSync(dir)) {
			const fullPath = join(dir, entry);
			const stat = statSync(fullPath);
			if (stat.isDirectory()) {
				walk(fullPath);
			} else if (entry === "index.md") {
				results.push(fullPath);
			}
		}
	}

	walk(specDir);
	return results;
}

function stripFrontmatter(content: string): string {
	const lines = content.split("\n");
	if (lines[0] !== "---") return content;
	const end = lines.indexOf("---", 1);
	if (end === -1) return content;
	return lines.slice(end + 1).join("\n");
}

export function buildContext(projectDir: string): string {
	const shDir = join(projectDir, ".superharness");
	if (!existsSync(shDir)) return "";

	const sections: string[] = [];

	// 1. using-superharness skill（取代 workflow.md 作为主要的会话上下文）
	const usingSuperharness = readFileOrNull(
		join(shDir, "using-superharness.md"),
	);
	if (usingSuperharness) {
		sections.push(
			`<EXTREMELY_IMPORTANT>\nYou have superharness.\n\nBelow is the full content of your 'using-superharness' skill — your guide to using skills. For all other skills, use the Skill tool:\n\n${stripFrontmatter(usingSuperharness)}\n</EXTREMELY_IMPORTANT>`,
		);
	}

	// 2. spec 规范（仅 index.md 文件）
	const specDir = join(shDir, "spec");
	if (existsSync(specDir)) {
		const indexFiles = collectIndexFiles(specDir);
		if (indexFiles.length > 0) {
			const guidelines = indexFiles
				.map((f) => {
					const relativePath = f.replace(`${shDir}/`, "");
					const content = readFileOrNull(f);
					return content ? `### ${relativePath}\n${content}` : null;
				})
				.filter(Boolean)
				.join("\n\n");

			if (guidelines) {
				sections.push(`<guidelines>\n${guidelines}\n</guidelines>`);
			}
		}
	}

	// 3. learn 语义信号规则（总开关与排除平台共用 learnDisabled）。
	if (!learnDisabled()) {
		sections.push(LEARN_RULES);
	}

	// 4. 非 claude-code 平台没有逐回合面包屑（UserPromptSubmit hook）；
	// 告知它们去哪里手动查找 workflow-state 指引。
	if (!process.env.CLAUDE_PROJECT_DIR) {
		sections.push(
			"<workflow-note>\n本平台无每回合面包屑注入。推进任务阶段前，自行读取 .superharness/workflow.md 中与 task.json phase 对应的 [workflow-state:{phase}] 块并遵循其 [required] 项。\n</workflow-note>",
		);
	}

	return sections.join("\n\n");
}

/** 构建 SessionStart 的输出对象。hookEventName 固定为 "SessionStart"。 */
export function buildOutput(context: string): HookOutput {
	return {
		hookSpecificOutput: {
			hookEventName: "SessionStart",
			additionalContext: context,
		},
	};
}

interface CursorHookOutput {
	additional_context: string;
}

/**
 * 构建 Cursor 原生 sessionStart 输出。Cursor 官方 schema 顶层字段即
 * `additional_context`，不做 hookSpecificOutput 包装（区别于 claude 协议）。
 */
export function buildCursorOutput(context: string): CursorHookOutput {
	return { additional_context: context };
}

function main(): void {
	if (hooksDisabled()) process.exit(0);

	// 非交互模式下跳过
	if (process.env.CLAUDE_NON_INTERACTIVE === "1") {
		process.exit(0);
	}

	const scriptPath = process.argv[1] || "";
	// .claude/ 装置在 Cursor 兼容层双跑环境下让位，防止与 .cursor/ 原生装置重复触发
	if (shouldYieldToCursor(scriptPath, process.env)) {
		process.exit(0);
	}

	const projectDir = getProjectDir({});
	const context = buildContext(projectDir);

	if (!context) {
		process.exit(0);
	}

	const host = detectHookHost(scriptPath);
	const payload =
		host === "cursor"
			? buildCursorOutput(adaptForPlatform(context))
			: buildOutput(adaptForPlatform(context));
	process.stdout.write(JSON.stringify(payload));
}

// 守卫：测试会 import 本模块；Vitest 会设置 VITEST=true。生产环境无条件执行 main()。
if (process.env.VITEST !== "true") {
	main();
}
