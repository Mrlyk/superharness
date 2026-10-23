import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import {
	type SkillDescriptor,
	discoverSkills,
	skillTargetsPlatform,
} from "../utils/fs.js";

import { capabilityInfo } from "./capability-info.js";
import { toolDependency } from "./tool-catalog.js";

export const TOOLKIT_PLATFORMS = [
	"claude-code",
	"codex",
	"qoder",
	"cursor",
] as const;
export const RUNTIME_PLATFORMS = [
	"claude-code",
	"codex",
	"qoder",
	"cursor",
] as const;
export type ToolkitPlatform =
	| (typeof RUNTIME_PLATFORMS)[number]
	| (typeof TOOLKIT_PLATFORMS)[number];
export type InstallScope = "global" | "project";
export interface Capability extends SkillDescriptor {
	description: string;
	title: string;
	summary: string;
	requires: string[];
	tools?: string[];
}
export const METHOD_SKILLS = new Set([
	"batch-grill-me",
	"implement",
	"writing-plans",
	"test-driven-development",
	"using-worktrees",
	"systematic-debugging",
	"implementation-review",
	"adversarial-review",
]);

export function capabilityCatalog(packageRoot: string): Capability[] {
	return discoverSkills(packageRoot)
		.filter((skill) => skill.name !== "using-superharness")
		.map((skill) => {
			const content = readFileSync(join(skill.sourceDir, "SKILL.md"), "utf-8");
			const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
			const meta = parse(match?.[1] ?? "") as Record<string, unknown>;
			if (
				meta.tools !== undefined &&
				(!Array.isArray(meta.tools) ||
					meta.tools.some((id) => typeof id !== "string"))
			)
				throw new Error(`工具依赖格式无效: ${skill.name}`);
			const tools = (meta.tools ?? []) as string[];
			for (const id of tools) toolDependency(id);
			return {
				...skill,
				...capabilityInfo({
					name: skill.name,
					description: String(meta.description ?? skill.name),
				}),
				description: String(meta.description ?? skill.name),
				requires: Array.isArray(meta.requires) ? meta.requires.map(String) : [],
				tools,
			};
		});
}

export function resolveSelection(
	catalog: Capability[],
	input: { skills: string[]; platforms: readonly ToolkitPlatform[] },
): Capability[] {
	const wanted = input.skills.includes("*")
		? catalog
				.filter((skill) =>
					input.platforms.every((platform) =>
						skillTargetsPlatform(skill, platform),
					),
				)
				.map((skill) => skill.name)
		: input.skills;
	if (!wanted.length || !input.platforms.length)
		throw new Error("请选择能力和宿主。");
	const selected = new Map<string, Capability>();
	const visiting = new Set<string>();
	function visit(name: string): void {
		if (visiting.has(name)) throw new Error(`技能依赖存在循环: ${name}`);
		if (selected.has(name)) return;
		const skill = catalog.find((entry) => entry.name === name);
		if (!skill) throw new Error(`未知能力: ${name}`);
		for (const platform of input.platforms) {
			if (
				![...RUNTIME_PLATFORMS, ...TOOLKIT_PLATFORMS].includes(platform) ||
				!skillTargetsPlatform(skill, platform)
			)
				throw new Error(`${name} 不支持 ${platform}`);
		}
		visiting.add(name);
		for (const dependency of skill.requires) visit(dependency);
		visiting.delete(name);
		selected.set(name, skill);
	}
	for (const name of wanted) visit(name);
	return [...selected.values()];
}
