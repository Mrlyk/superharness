import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

export interface LegacyTaskSummary {
	taskId: string;
	title: string;
	phase: string;
	status: string;
	path: string;
}

export interface RuntimeMigrationPlan {
	fromVersion: string;
	toVersion: "3.0";
	historicalTasks: LegacyTaskSummary[];
	activeTasks: LegacyTaskSummary[];
	corruptTasks: string[];
	remove: string[];
	conflicts: string[];
	requiresForce: boolean;
}

export interface RuntimeMigrationInput {
	projectDir: string;
	force: boolean;
	now?: () => Date;
	deferMarker?: boolean;
}

export interface RuntimeMigrationResult {
	migrated: boolean;
	markerPath: string;
	plan: RuntimeMigrationPlan;
	conflicts: string[];
	pendingMarkerPath?: string;
}

export class RuntimeMigrationError extends Error {
	exitCode: number;
	report: RuntimeMigrationPlan;

	constructor(message: string, exitCode: number, report: RuntimeMigrationPlan) {
		super(message);
		this.name = "RuntimeMigrationError";
		this.exitCode = exitCode;
		this.report = report;
	}
}

function taskTerminal(task: Record<string, unknown>): boolean {
	return (
		task.status === "completed" ||
		task.status === "discarded" ||
		task.status === "cancelled" ||
		task.phase === "complete" ||
		task.phase === "discarded"
	);
}

function readVersion(projectDir: string): string {
	try {
		const config = parseYaml(
			readFileSync(join(projectDir, ".superharness", "config.yaml"), "utf-8"),
		) as { _meta?: { superharnessVersion?: unknown } };
		return String(config?._meta?.superharnessVersion ?? "2.x");
	} catch {
		return "2.x";
	}
}

function scanLegacyTasks(projectDir: string): {
	historical: LegacyTaskSummary[];
	active: LegacyTaskSummary[];
	corrupt: string[];
} {
	const root = join(projectDir, ".superharness", "tasks");
	const historical: LegacyTaskSummary[] = [];
	const active: LegacyTaskSummary[] = [];
	const corrupt: string[] = [];
	if (!existsSync(root)) return { historical, active, corrupt };
	for (const taskId of readdirSync(root).sort()) {
		const path = join(root, taskId, "task.json");
		if (!existsSync(path)) continue;
		let task: Record<string, unknown>;
		try {
			const parsed = JSON.parse(readFileSync(path, "utf-8")) as unknown;
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
				throw new Error("invalid schema");
			}
			task = parsed as Record<string, unknown>;
		} catch {
			corrupt.push(taskId);
			continue;
		}
		if (task.schema_version === 3) continue;
		const summary: LegacyTaskSummary = {
			taskId,
			title: typeof task.title === "string" ? task.title : taskId,
			phase: typeof task.phase === "string" ? task.phase : "unknown",
			status: typeof task.status === "string" ? task.status : "unknown",
			path,
		};
		historical.push(summary);
		if (!taskTerminal(task)) active.push(summary);
	}
	return { historical, active, corrupt };
}

export function planRuntimeMigration(projectDir: string): RuntimeMigrationPlan {
	const tasks = scanLegacyTasks(projectDir);
	const workflow = join(projectDir, ".superharness", "workflow.md");
	return {
		fromVersion: readVersion(projectDir),
		toVersion: "3.0",
		historicalTasks: tasks.historical,
		activeTasks: tasks.active,
		corruptTasks: tasks.corrupt,
		remove: existsSync(workflow) ? [".superharness/workflow.md"] : [],
		conflicts: existsSync(workflow) ? [".superharness/workflow.md"] : [],
		requiresForce: tasks.active.length > 0,
	};
}

function writeAtomic(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(temp, content);
		renameSync(temp, path);
	} catch (error) {
		rmSync(temp, { force: true });
		throw error;
	}
}

function timestamp(now: Date): string {
	return now.toISOString().replace(/[:.]/g, "-");
}

function archiveWorkflow(projectDir: string, archiveRoot: string): string[] {
	const source = join(projectDir, ".superharness", "workflow.md");
	if (!existsSync(source)) return [];
	const destination = join(archiveRoot, "conflicts", "workflow.md");
	mkdirSync(dirname(destination), { recursive: true });
	cpSync(source, destination);
	rmSync(source, { force: true });
	return [destination];
}

function migrateConfig(projectDir: string): void {
	const path = join(projectDir, ".superharness", "config.yaml");
	let config: Record<string, unknown> = {};
	if (existsSync(path)) {
		const parsed = parseYaml(readFileSync(path, "utf-8")) as unknown;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			config = parsed as Record<string, unknown>;
		}
	}
	config = Object.fromEntries(
		Object.entries(config).filter(
			([key]) => key !== "qa" && key !== "workflow" && key !== "profile",
		),
	);
	config.runtime = { schema_version: 3 };
	writeAtomic(path, stringifyYaml(config));
}

function installedAssetsHash(projectDir: string): string {
	const configPath = join(projectDir, ".superharness", "config.yaml");
	return createHash("sha256")
		.update(existsSync(configPath) ? readFileSync(configPath) : Buffer.alloc(0))
		.digest("hex");
}

export function migrateRuntimeProject(
	input: RuntimeMigrationInput,
): RuntimeMigrationResult {
	const plan = planRuntimeMigration(input.projectDir);
	const migrationRoot = join(
		input.projectDir,
		".superharness",
		"migrations",
		"3.0",
	);
	const markerPath = join(migrationRoot, "migration-marker.json");
	if (existsSync(markerPath)) {
		return { migrated: false, markerPath, plan, conflicts: [] };
	}
	if (plan.corruptTasks.length > 0) {
		throw new RuntimeMigrationError(
			`task/schema 损坏: ${plan.corruptTasks.join(", ")}`,
			5,
			plan,
		);
	}
	if (plan.activeTasks.length > 0 && !input.force) {
		throw new RuntimeMigrationError(
			`存在未结束的 2.x task: ${plan.activeTasks.map((task) => task.taskId).join(", ")}`,
			2,
			plan,
		);
	}

	const lockPath = join(
		input.projectDir,
		".superharness",
		"migrations",
		"update.lock",
	);
	mkdirSync(dirname(lockPath), { recursive: true });
	try {
		mkdirSync(lockPath, { recursive: false });
	} catch {
		throw new RuntimeMigrationError("迁移锁已被占用", 6, plan);
	}
	try {
		const now = (input.now ?? (() => new Date()))();
		const archiveRoot = join(migrationRoot, timestamp(now));
		const conflicts = archiveWorkflow(input.projectDir, archiveRoot);
		migrateConfig(input.projectDir);
		if (input.force && plan.activeTasks.length > 0) {
			writeAtomic(
				join(migrationRoot, "task-compat.json"),
				`${JSON.stringify(
					{
						schema_version: 1,
						legacy_readonly: plan.activeTasks.map((task) => task.taskId),
					},
					null,
					2,
				)}\n`,
			);
		}
		const pendingMarkerPath = input.deferMarker
			? `${markerPath}.pending`
			: markerPath;
		writeAtomic(
			pendingMarkerPath,
			`${JSON.stringify(
				{
					from_version: plan.fromVersion,
					to_version: "3.0",
					project_update_api_version: 2,
					migrated_at: now.toISOString(),
					forced: input.force,
					legacy_task_count: plan.historicalTasks.length,
					conflicts,
					installed_assets_hash: installedAssetsHash(input.projectDir),
				},
				null,
				2,
			)}\n`,
		);
		return {
			migrated: true,
			markerPath,
			plan,
			conflicts,
			...(input.deferMarker ? { pendingMarkerPath } : {}),
		};
	} finally {
		rmSync(lockPath, { recursive: true, force: true });
	}
}
