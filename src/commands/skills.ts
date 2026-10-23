import { resolve } from "node:path";
import { Command } from "commander";
import {
	RUNTIME_PLATFORMS,
	TOOLKIT_PLATFORMS,
	type ToolkitPlatform,
	capabilityCatalog,
} from "../toolkit/catalog.js";
import { installSelectionWithTools } from "../toolkit/e2e-tools.js";
import { removeSelection } from "../toolkit/install.js";
import {
	InstallationCancelled,
	selectInteractively,
} from "../toolkit/interactive.js";
import { isRuntimeProject } from "../toolkit/runtime-layout.js";
import { defaultContext, readManifest } from "../toolkit/state.js";
import type { InstallManifest } from "../toolkit/state.js";
import { updateInstalledSkills } from "../toolkit/update-selection.js";
import { getPackageRoot } from "../utils/fs.js";
import { createSkillsMigrateCommand } from "./skills-migrate.js";

interface SkillOptions {
	skill?: string[];
	category?: string[];
	agent?: string[];
	global?: boolean;
	project?: string | boolean;
	yes?: boolean;
	json?: boolean;
	available?: boolean;
}
function normalize(values: string[] = []): string[] {
	return values.flatMap((value) => value.split(",")).filter(Boolean);
}
function addOptions(command: Command): Command {
	return command
		.option(
			"-s, --skill <skill>",
			"选择能力（可重复，* 代表全部）",
			(value, prior: string[]) => [...prior, value],
			[],
		)
		.option(
			"-a, --agent <agent>",
			"宿主（可重复）",
			(value, prior: string[]) => [...prior, value],
			[],
		)
		.option("-g, --global", "安装到用户目录")
		.option("-p, --project [path]", "安装到当前或指定项目")
		.option("-y, --yes", "使用完整参数直接执行")
		.option("--json", "输出 JSON");
}
function getContext(options: SkillOptions) {
	if (options.global && options.project)
		throw new Error("--global 与 --project 不能同时使用。");
	const context = defaultContext(options.project ? "project" : "global");
	if (typeof options.project === "string")
		context.projectDir = resolve(options.project);
	return context;
}
function getPlatforms(options: SkillOptions): ToolkitPlatform[] {
	const values = normalize(options.agent);
	for (const platform of values)
		if (![...TOOLKIT_PLATFORMS].some((entry) => entry === platform))
			throw new Error(`不支持的宿主: ${platform}`);
	return [...new Set(values)] as ToolkitPlatform[];
}

function toolSummary(result: InstallManifest): string {
	return result.tools?.length
		? `\n配套工具：${result.tools.map((tool) => `${tool.id}（${tool.status === "configured" ? "MCP 已配置" : tool.status === "reused" ? "复用已有" : "已安装"}）`).join("、")}\n${result.tools.flatMap((tool) => (tool.authorization ? [tool.authorization] : [])).join("\n")}`
		: "";
}

async function runAdd(names: string[], options: SkillOptions): Promise<void> {
	let context = getContext(options);
	const packageRoot = getPackageRoot();
	let skills = normalize([...names, ...(options.skill ?? [])]);
	const categories = [...new Set(normalize(options.category))];
	if (categories.length) {
		const catalog = capabilityCatalog(packageRoot);
		const available = [...new Set(catalog.map((skill) => skill.category))];
		for (const category of categories) {
			if (!available.some((value) => value === category))
				throw new Error(
					`未知技能分区: ${category}。可用分区: ${available.join(", ")}`,
				);
		}
		skills = [
			...new Set([
				...skills,
				...catalog
					.filter((skill) => categories.includes(skill.category))
					.map((skill) => skill.name),
			]),
		];
	}
	let platforms = getPlatforms(options);
	if (!options.yes) {
		const runtime = isRuntimeProject(context);
		const selection = await selectInteractively({
			packageRoot,
			userDir: context.userDir,
			runtimePlatforms: runtime
				? [
						...new Set(
							readManifest(context).skills.map((skill) => skill.platform),
						),
					]
				: undefined,
			skills,
			platforms,
			scope: context.scope,
		});
		({ skills, platforms } = selection);
		context = { ...context, scope: selection.scope };
	} else if (!skills.length || !platforms.length)
		throw new Error("--yes 需要同时指定能力与 --agent；默认全局安装。");
	const result = await installSelectionWithTools({
		...context,
		packageRoot,
		skills,
		platforms,
	});
	console.log(
		options.json
			? JSON.stringify(result)
			: `已安装 ${result.skills.length} 项技能。重新打开宿主后，通过 superharness-<能力名> 使用。${toolSummary(result)}`,
	);
}

async function runAddSafely(
	names: string[],
	options: SkillOptions,
): Promise<void> {
	try {
		await runAdd(names, options);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = error instanceof InstallationCancelled ? 130 : 1;
	}
}

export function createSkillsCommand(): Command {
	const command = new Command("skills").description(
		"安装、更新和卸载所需能力；默认全局，--project 指定项目",
	);
	command.addCommand(createSkillsMigrateCommand());
	command.addCommand(
		addOptions(
			new Command("add")
				.argument("[names...]", "能力名称")
				.option(
					"-c, --category <category>",
					"安装整个技能分区，例如 quality（可重复或逗号分隔）",
					(value, prior: string[]) => [...prior, value],
					[],
				),
		).action(runAddSafely),
	);
	command.addCommand(
		addOptions(
			new Command("list").alias("ls").option("--available", "列出可安装能力"),
		).action((options: SkillOptions) => {
			const result = options.available
				? capabilityCatalog(getPackageRoot()).map(
						({ name, description, requires, platforms, tools }) => ({
							name,
							description,
							requires,
							platforms,
							tools,
						}),
					)
				: readManifest(getContext(options)).skills;
			console.log(
				options.json
					? JSON.stringify(result)
					: result
							.map(
								(entry) =>
									`${entry.name}${"platform" in entry ? ` (${entry.platform})` : ` — ${entry.description}`}`,
							)
							.join("\n") || "尚未安装能力。",
			);
		}),
	);
	command.addCommand(
		addOptions(
			new Command("remove")
				.alias("rm")
				.argument("<names...>", "要移除的能力，* 代表全部"),
		).action((names: string[], options: SkillOptions) => {
			const context = getContext(options);
			const platforms = getPlatforms(options);
			const result = removeSelection({
				...context,
				skills: normalize([...names, ...(options.skill ?? [])]),
				platforms: platforms.length ? platforms : [...RUNTIME_PLATFORMS],
			});
			console.log(
				options.json
					? JSON.stringify(result)
					: `已移除所选能力，保留 ${result.skills.length} 项技能。`,
			);
		}),
	);
	command.addCommand(
		addOptions(
			new Command("update").argument("[names...]", "要更新的已安装能力"),
		).action(async (names: string[], options: SkillOptions) => {
			const context = getContext(options);
			await updateInstalledSkills(context, {
				packageRoot: getPackageRoot(),
				names: normalize([...names, ...(options.skill ?? [])]),
				platforms: getPlatforms(options),
			});
			console.log(
				options.json
					? JSON.stringify(readManifest(context))
					: `已使用当前安装器版本更新所选技能。获取新版安装器请运行 npm install -g superharness@latest。${toolSummary(readManifest(context))}`,
			);
		}),
	);
	return command;
}
