import { existsSync } from "node:fs";
import { join } from "node:path";
import { stdin } from "node:process";
import { confirm, multiselect, note, select } from "@clack/prompts";
import {
	type InstallScope,
	TOOLKIT_PLATFORMS,
	type ToolkitPlatform,
	capabilityCatalog,
	resolveSelection,
} from "./catalog.js";
import { searchCapabilities } from "./search-prompt.js";

interface InteractiveInput {
	packageRoot: string;
	userDir: string;
	skills: string[];
	platforms: ToolkitPlatform[];
	scope?: InstallScope;
	runtimePlatforms?: ToolkitPlatform[];
}
export class InstallationCancelled extends Error {
	constructor() {
		super("已取消安装。");
	}
}
function answer<T>(value: T | symbol): T {
	if (typeof value === "symbol") throw new InstallationCancelled();
	return value;
}
export async function selectSkills(
	packageRoot = process.cwd(),
): Promise<string[]> {
	if (!stdin.isTTY)
		throw new Error("当前没有交互终端。请提供 --skill 并使用 --yes。");
	return answer(await searchCapabilities(capabilityCatalog(packageRoot)));
}
export async function selectInteractively(input: InteractiveInput) {
	if (!stdin.isTTY)
		throw new Error("当前没有交互终端。请提供 --skill、--agent 并使用 --yes。");
	const catalog = capabilityCatalog(input.packageRoot);
	const skills = input.skills.length
		? input.skills
		: answer(await searchCapabilities(catalog));
	const platforms = input.platforms.length
		? input.platforms
		: answer(
				await multiselect<ToolkitPlatform>({
					message: "选择宿主（空格切换，Enter 继续）",
					options: TOOLKIT_PLATFORMS.map((platform) => ({
						value: platform,
						label: platform,
						hint: existsSync(
							join(
								input.userDir,
								platform === "claude-code" ? ".claude" : `.${platform}`,
							),
						)
							? "已检测到"
							: undefined,
					})),
					initialValues: input.runtimePlatforms?.length
						? input.runtimePlatforms
						: ["codex"],
					required: true,
				}),
			);
	const scope =
		input.scope ??
		answer(
			await select<InstallScope>({
				message: "安装范围",
				options: [
					{ value: "global", label: "全局安装" },
					{ value: "project", label: "当前项目" },
				],
				initialValue: "global",
			}),
		);
	const selected = [
		...new Set(
			platforms.flatMap((platform) =>
				resolveSelection(catalog, { skills, platforms: [platform] }).map(
					(skill) => skill.name,
				),
			),
		),
	];
	note(
		[
			`能力：${selected.join(", ")}`,
			`宿主：${platforms.join(", ")}`,
			`范围：${scope === "global" ? "全局" : "当前项目"}`,
			"缺少的配套 CLI 从公共 npm registry 安装。",
		].join("\n"),
		"安装清单",
	);
	if (!answer(await confirm({ message: "确认安装？", initialValue: true })))
		throw new InstallationCancelled();
	return { skills, platforms, scope };
}
