import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
	RuntimeMigrationError,
	migrateRuntimeProject,
	planRuntimeMigration,
} from "../../../src/internal/runtime-migration.js";

const tempDirs: string[] = [];

function makeProject(): string {
	const directory = mkdtempSync(join(tmpdir(), "sh-runtime-migration-"));
	tempDirs.push(directory);
	const shDir = join(directory, ".superharness");
	mkdirSync(join(shDir, "tasks"), { recursive: true });
	writeFileSync(
		join(shDir, "config.yaml"),
		[
			"project:",
			"  name: migration-fixture",
			"qa:",
			"  services: []",
			"custom_field:",
			"  keep: true",
			"_meta:",
			'  superharnessVersion: "2.3.0"',
			"",
		].join("\n"),
	);
	writeFileSync(join(shDir, "workflow.md"), "# user customized workflow\n");
	return directory;
}

function writeLegacyTask(
	projectDir: string,
	taskId: string,
	state: Record<string, unknown> | string,
): void {
	const directory = join(projectDir, ".superharness", "tasks", taskId);
	mkdirSync(directory, { recursive: true });
	writeFileSync(
		join(directory, "task.json"),
		typeof state === "string" ? state : `${JSON.stringify(state)}\n`,
	);
}

afterEach(() => {
	for (const directory of tempDirs.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

describe("2.x to 3.0 runtime migration", () => {
	it("plans without mutating and reports active legacy tasks", () => {
		const projectDir = makeProject();
		writeLegacyTask(projectDir, "active", {
			title: "Active",
			phase: "implement",
			status: "in_progress",
		});

		const report = planRuntimeMigration(projectDir);

		expect(report.activeTasks).toEqual([
			expect.objectContaining({ taskId: "active", phase: "implement" }),
		]);
		expect(report.remove).toContain(".superharness/workflow.md");
		expect(existsSync(join(projectDir, ".superharness", "migrations"))).toBe(
			false,
		);
	});

	it("blocks ordinary migration when an unfinished legacy task exists", () => {
		const projectDir = makeProject();
		writeLegacyTask(projectDir, "active", {
			phase: "check",
			status: "review",
		});

		expect(() => migrateRuntimeProject({ projectDir, force: false })).toThrow(
			RuntimeMigrationError,
		);
		try {
			migrateRuntimeProject({ projectDir, force: false });
		} catch (error) {
			expect((error as RuntimeMigrationError).exitCode).toBe(2);
		}
		expect(existsSync(join(projectDir, ".superharness", "workflow.md"))).toBe(
			true,
		);
	});

	it("force migrates safely, preserves tasks, and is idempotent", () => {
		const projectDir = makeProject();
		writeLegacyTask(projectDir, "active", {
			title: "Active",
			phase: "implement",
			status: "in_progress",
		});
		const originalTask = readFileSync(
			join(projectDir, ".superharness", "tasks", "active", "task.json"),
			"utf-8",
		);
		const now = () => new Date("2026-08-27T08:00:00.000Z");

		const first = migrateRuntimeProject({ projectDir, force: true, now });
		const second = migrateRuntimeProject({ projectDir, force: true, now });

		expect(first.migrated).toBe(true);
		expect(second.migrated).toBe(false);
		expect(existsSync(join(projectDir, ".superharness", "workflow.md"))).toBe(
			false,
		);
		expect(
			readFileSync(
				join(projectDir, ".superharness", "tasks", "active", "task.json"),
				"utf-8",
			),
		).toBe(originalTask);
		const compat = JSON.parse(
			readFileSync(
				join(
					projectDir,
					".superharness",
					"migrations",
					"3.0",
					"task-compat.json",
				),
				"utf-8",
			),
		) as { legacy_readonly: string[] };
		expect(compat.legacy_readonly).toEqual(["active"]);
		const config = parseYaml(
			readFileSync(join(projectDir, ".superharness", "config.yaml"), "utf-8"),
		) as Record<string, unknown>;
		expect(config).not.toHaveProperty("qa");
		expect(config).toMatchObject({
			runtime: { schema_version: 3 },
			custom_field: { keep: true },
		});
		const conflictRoot = join(
			projectDir,
			".superharness",
			"migrations",
			"3.0",
			"2026-08-27T08-00-00-000Z",
			"conflicts",
		);
		expect(readdirSync(conflictRoot)).toContain("workflow.md");
	});

	it("treats corrupt task state as unsafe", () => {
		const projectDir = makeProject();
		writeLegacyTask(projectDir, "broken", "{not json");

		try {
			migrateRuntimeProject({ projectDir, force: true });
			throw new Error("expected migration failure");
		} catch (error) {
			expect(error).toBeInstanceOf(RuntimeMigrationError);
			expect((error as RuntimeMigrationError).exitCode).toBe(5);
		}
	});
});
