import {
	existsSync,
	fstatSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { withTaskLock } from "../../../src/utils/task-lock.js";

const directories: string[] = [];

vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	return { ...actual, writeSync: vi.fn(actual.writeSync) };
});

afterEach(() => {
	vi.mocked(writeSync).mockClear();
	for (const directory of directories.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

it.each([false, true])(
	"cleans a failed owner write without deleting a replacement, replaced=%s",
	(replaced) => {
		const directory = mkdtempSync(join(tmpdir(), "sh-task-lock-"));
		directories.push(directory);
		const taskPath = join(directory, "task.json");
		const lockPath = `${taskPath}.lock`;
		let descriptor = -1;
		vi.mocked(writeSync).mockImplementationOnce((fd) => {
			descriptor = fd;
			if (replaced) {
				rmSync(lockPath);
				writeFileSync(lockPath, "replacement");
			}
			throw new Error("owner write failed");
		});

		expect(() => withTaskLock(taskPath, () => "unexpected")).toThrow(
			"owner write failed",
		);
		expect(() => fstatSync(descriptor)).toThrow("EBADF");
		expect(existsSync(lockPath)).toBe(replaced);
		if (replaced) expect(readFileSync(lockPath, "utf-8")).toBe("replacement");
	},
);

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
