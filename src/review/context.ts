/**
- Create Time: 2026/7/21 12:26
- Description:
  - 为 PRD/Plan 对抗审查构建最小只读上下文。
  - 校验任务目录和审查材料路径，防止上下文越界。
  *
  - 输出格式：返回包含目标文件、材料绝对路径和原始需求摘要的 ReviewContext。
*/
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export type ReviewTarget = "prd" | "plan";

export interface BuildReviewContextRequest {
	projectRoot?: string;
	taskDir: string;
	target: ReviewTarget;
}

export interface ReviewMaterial {
	role: "task" | "prd" | "plan" | "contract" | "project-spec";
	path: string;
}

export interface ReviewContext {
	target: ReviewTarget;
	targetPath: string;
	materials: ReviewMaterial[];
	originalRequirementSummary?: string;
	gitDiff?: string;
}

function isWithin(parent: string, child: string): boolean {
	const childRelative = relative(parent, child);
	return (
		childRelative === "" ||
		(!childRelative.startsWith("..") && childRelative !== "..")
	);
}

function readTaskMaterial(taskDir: string, name: string): string {
	const path = realpathSync(join(taskDir, name));
	if (!isWithin(taskDir, path)) {
		throw new Error(`Review context path escapes the task directory: ${name}`);
	}
	return path;
}

function readOriginalRequirement(taskDir: string): string {
	const tracePath = readTaskMaterial(taskDir, "trace.jsonl");
	const trace = readFileSync(tracePath, "utf8");
	for (const line of trace.split("\n")) {
		if (!line.trim()) continue;
		try {
			const event = JSON.parse(line) as Record<string, unknown>;
			if (
				event.event === "workflow:start" &&
				typeof event.detail === "string"
			) {
				return event.detail.replace(/^(?:用户输入|User input):\s*/u, "");
			}
		} catch {
			// 忽略与审查上下文无关的损坏 trace 行。
		}
	}
	throw new Error("workflow:start requirement summary is missing");
}

function inferProjectRoot(taskDir: string): string {
	return resolve(taskDir, "..", "..", "..");
}

function readProjectSpecIndexes(projectRoot: string): ReviewMaterial[] {
	const specPath = join(projectRoot, ".superharness", "spec");
	if (!existsSync(specPath)) return [];
	const specRoot = realpathSync(specPath);
	return readdirSync(specRoot, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
		.map((entry) => join(specRoot, entry.name, "index.md"))
		.filter((path) => existsSync(path))
		.map((path) => realpathSync(path))
		.filter((path) => {
			if (!isWithin(specRoot, path)) {
				throw new Error(
					"Project specification index escapes .superharness/spec",
				);
			}
			return true;
		})
		.sort()
		.map((path) => ({ role: "project-spec" as const, path }));
}

export function buildReviewContext(
	request: BuildReviewContextRequest,
): ReviewContext {
	const taskDir = realpathSync(request.taskDir);
	const projectRoot = realpathSync(
		request.projectRoot ?? inferProjectRoot(taskDir),
	);
	const tasksRoot = realpathSync(join(projectRoot, ".superharness", "tasks"));
	if (!isWithin(tasksRoot, taskDir) || dirname(taskDir) !== tasksRoot) {
		throw new Error("Review task directory must be under .superharness/tasks");
	}
	const taskPath = existsSync(join(taskDir, "task.json"))
		? readTaskMaterial(taskDir, "task.json")
		: undefined;
	const task = taskPath
		? (JSON.parse(readFileSync(taskPath, "utf-8")) as {
				schema_version?: number;
			})
		: {};
	if (task.schema_version === 3 && taskPath) {
		const planPath = existsSync(join(taskDir, "plan.md"))
			? readTaskMaterial(taskDir, "plan.md")
			: undefined;
		if (request.target === "plan" && !planPath) {
			throw new Error("schema v3 plan review requires plan.md");
		}
		let gitDiff = "";
		try {
			gitDiff = String(
				execFileSync("git", ["diff", "HEAD", "--binary", "--no-ext-diff"], {
					cwd: projectRoot,
					encoding: "utf-8",
					stdio: ["ignore", "pipe", "ignore"],
				}),
			);
		} catch {
			// Empty diff remains explicit evidence when Git is unavailable.
		}
		return {
			target: request.target,
			targetPath: planPath ?? taskPath,
			materials: [
				{ role: "task", path: taskPath },
				...(planPath ? [{ role: "plan" as const, path: planPath }] : []),
				...readProjectSpecIndexes(projectRoot),
			],
			gitDiff,
		};
	}
	const prdPath = readTaskMaterial(taskDir, "prd.md");
	const contractPath = readTaskMaterial(taskDir, "contract.md");
	if (request.target === "plan") {
		const planPath = readTaskMaterial(taskDir, "plan.md");
		return {
			target: "plan",
			targetPath: planPath,
			materials: [
				{ role: "plan", path: planPath },
				{ role: "prd", path: prdPath },
				{ role: "contract", path: contractPath },
				...readProjectSpecIndexes(projectRoot),
			],
		};
	}
	return {
		target: "prd",
		targetPath: prdPath,
		materials: [
			{ role: "prd", path: prdPath },
			{ role: "contract", path: contractPath },
		],
		originalRequirementSummary: readOriginalRequirement(taskDir),
	};
}
