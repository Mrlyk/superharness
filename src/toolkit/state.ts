import { createHash } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { InstalledAgent } from "./agents.js";
import {
	type InstallScope,
	RUNTIME_PLATFORMS,
	type ToolkitPlatform,
} from "./catalog.js";
import {
	discoverRuntimeSkills,
	installedDirectoryName,
	runtimeSkillDirectory,
} from "./runtime-layout.js";
import type { ToolBinding } from "./tool-packages.js";

export interface InstallContext {
	projectDir: string;
	userDir: string;
	stateDir: string;
	scope: InstallScope;
	runtime?: boolean;
}
export interface InstalledSkill {
	name: string;
	platform: ToolkitPlatform;
	version: string;
	digest: string;
	requiredBy: string[];
	layout?:
		| "native"
		| "runtime"
		| "legacy-codex"
		| "legacy-cursor-flat"
		| "shared"
		| "shared-runtime";
}
export interface InstallManifest {
	schema_version: "toolkit-install/v1";
	skills: InstalledSkill[];
	tools?: ToolBinding[];
	agents?: InstalledAgent[];
}
export function defaultContext(scope: InstallScope): InstallContext {
	const userDir = process.env.SUPERHARNESS_USER_HOME || homedir();
	return {
		scope,
		projectDir: process.cwd(),
		userDir,
		stateDir:
			process.env.SUPERHARNESS_HOME ||
			join(userDir, ".local", "share", "superharness"),
	};
}
export function installRoot(context: InstallContext): string {
	return resolve(
		context.scope === "global" ? context.userDir : context.projectDir,
	);
}
export function manifestPath(context: InstallContext): string {
	return context.scope === "global"
		? join(context.stateDir, "global-skills.json")
		: join(installRoot(context), ".superharness", "skills.json");
}
export function skillDirectory(
	context: InstallContext,
	platform: ToolkitPlatform,
): string {
	const root = installRoot(context);
	const host = platform === "claude-code" ? ".claude" : `.${platform}`;
	return join(root, host, "skills");
}
export function skillAssetPaths(
	context: InstallContext,
	skill: {
		name: string;
		platform: ToolkitPlatform;
		layout?: InstalledSkill["layout"];
	},
): string[] {
	const name = installedDirectoryName(skill);
	if (skill.layout === "shared" || skill.layout === "shared-runtime")
		return [join(installRoot(context), ".agents/skills", name)];
	if (skill.layout === "legacy-codex")
		return [join(context.projectDir, ".codex/skills", name)];
	if (skill.layout === "legacy-cursor-flat")
		return [join(context.projectDir, ".cursor/commands", `${name}.md`)];
	if (skill.layout === "runtime")
		return [join(runtimeSkillDirectory(context, skill.platform), name)];
	if (
		context.scope === "project" &&
		skill.platform === "codex" &&
		skill.layout === undefined
	)
		return [join(installRoot(context), ".agents", "skills", name)];
	return [join(skillDirectory(context, skill.platform), name)];
}
export function readManifest(context: InstallContext): InstallManifest {
	const path = manifestPath(context);
	if (!existsSync(path))
		return discoverRuntimeSkills(context, {
			schema_version: "toolkit-install/v1",
			skills: [],
		});
	const value = JSON.parse(readFileSync(path, "utf-8")) as InstallManifest;
	if (
		value.schema_version !== "toolkit-install/v1" ||
		(value.agents !== undefined &&
			(!Array.isArray(value.agents) ||
				value.agents.some(
					(agent) =>
						!agent ||
						!/^\.(codex|claude|qoder|cursor)\/agents\/(check|research|learn-summarizer|adversarial-reviewer)\.(md|toml)$/.test(
							agent.path,
						) ||
						!/^[a-f0-9]{64}$/.test(agent.digest) ||
						!RUNTIME_PLATFORMS.some((platform) => platform === agent.platform),
				))) ||
		(value.tools !== undefined &&
			(!Array.isArray(value.tools) ||
				value.tools.some(
					(tool) =>
						!tool ||
						typeof tool.id !== "string" ||
						!["configured", "installed", "reused"].includes(tool.status),
				))) ||
		!Array.isArray(value.skills) ||
		value.skills.some(
			(item) =>
				!item ||
				!/^[a-z0-9][a-z0-9-]*$/.test(item.name) ||
				!RUNTIME_PLATFORMS.some((platform) => platform === item.platform) ||
				!/^[a-f0-9]{64}$/.test(item.digest) ||
				!Array.isArray(item.requiredBy) ||
				(item.layout !== undefined &&
					item.layout !== "native" &&
					item.layout !== "runtime" &&
					item.layout !== "shared" &&
					item.layout !== "shared-runtime" &&
					item.layout !== "legacy-codex" &&
					item.layout !== "legacy-cursor-flat") ||
				item.requiredBy.some((name) => !/^[a-z0-9][a-z0-9-]*$/.test(name)),
		)
	)
		throw new Error(`无法识别安装清单，已保留: ${path}`);
	// Once ownership is recorded, untracked copies must not be adopted on reads.
	return value;
}
export function writeJson(path: string, value: unknown): void {
	mkdirSync(dirname(path), { recursive: true });
	const temporary = `${path}.${process.pid}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
		mode: 0o600,
	});
	renameSync(temporary, path);
}
function isPythonBytecodeCache(path: string): boolean {
	return readdirSync(path).every(
		(name) =>
			/^.+\.(?:cpython-\d+|pypy-?\d+)[\w.-]*\.py[co]$/u.test(name) &&
			lstatSync(join(path, name)).isFile(),
	);
}

export function treeDigest(root: string, ignorePythonCache = false): string {
	const hash = createHash("sha256");
	const stat = lstatSync(root);
	if (stat.isSymbolicLink())
		throw new Error(`Unsupported symbolic link: ${root}`);
	if (stat.isFile()) return hash.update(readFileSync(root)).digest("hex");
	function walk(dir: string): void {
		for (const entry of readdirSync(dir).sort()) {
			const path = join(dir, entry);
			const stat = lstatSync(path);
			if (stat.isSymbolicLink())
				throw new Error(`安装目录包含符号链接，已保留: ${path}`);
			if (
				ignorePythonCache &&
				entry === "__pycache__" &&
				stat.isDirectory() &&
				isPythonBytecodeCache(path)
			)
				continue;
			hash.update(path.slice(root.length));
			if (stat.isDirectory()) walk(path);
			else hash.update(readFileSync(path));
		}
	}
	walk(root);
	return hash.digest("hex");
}
