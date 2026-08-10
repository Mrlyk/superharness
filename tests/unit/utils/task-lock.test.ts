import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { withTaskLock } from "../../../src/utils/task-lock.js";

const directories: string[] = [];

afterEach(() => {
	for (const directory of directories.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

it("preserves a stale lock for explicit recovery", () => {
	const directory = mkdtempSync(join(tmpdir(), "sh-task-lock-"));
	directories.push(directory);
	const taskPath = join(directory, "task.json");
	writeFileSync(taskPath, "{}\n");
	const lockPath = `${taskPath}.lock`;
	writeFileSync(
		lockPath,
		JSON.stringify({ pid: 999_999_999, acquired_at: "old" }),
	);

	expect(() => withTaskLock(taskPath, () => "claimed")).toThrow(
		"TASK_STATE_STALE",
	);
	expect(existsSync(lockPath)).toBe(true);
	expect(existsSync(`${lockPath}.999999999.stale`)).toBe(false);
});

it("keeps a live owner lock intact", () => {
	const directory = mkdtempSync(join(tmpdir(), "sh-task-lock-"));
	directories.push(directory);
	const taskPath = join(directory, "task.json");
	writeFileSync(taskPath, "{}\n");
	const lockPath = `${taskPath}.lock`;
	writeFileSync(
		lockPath,
		JSON.stringify({ pid: process.pid, acquired_at: "now" }),
	);

	expect(() => withTaskLock(taskPath, () => undefined)).toThrow(
		"TASK_STATE_BUSY",
	);
	expect(existsSync(lockPath)).toBe(true);
});

it("does not release a replacement lock owned by another controller", () => {
	const directory = mkdtempSync(join(tmpdir(), "sh-task-lock-"));
	directories.push(directory);
	const taskPath = join(directory, "task.json");
	writeFileSync(taskPath, "{}\n");
	const lockPath = `${taskPath}.lock`;

	expect(
		withTaskLock(taskPath, () => {
			rmSync(lockPath);
			writeFileSync(
				lockPath,
				JSON.stringify({ pid: process.pid, acquired_at: "replacement" }),
			);
			return "done";
		}),
	).toBe("done");
	expect(JSON.parse(readFileSync(lockPath, "utf-8"))).toMatchObject({
		acquired_at: "replacement",
	});
});
