import { randomUUID } from "node:crypto";
import {
	closeSync,
	fstatSync,
	lstatSync,
	openSync,
	readFileSync,
	unlinkSync,
	writeSync,
} from "node:fs";

interface LockOwner {
	pid: number;
	acquired_at: string;
	token?: string;
}

function readOwner(lockPath: string): LockOwner | undefined {
	try {
		const value = JSON.parse(readFileSync(lockPath, "utf-8")) as unknown;
		if (
			typeof value === "object" &&
			value !== null &&
			typeof (value as Record<string, unknown>).pid === "number" &&
			Number.isSafeInteger((value as Record<string, unknown>).pid)
		)
			return value as LockOwner;
	} catch {
		return undefined;
	}
	return undefined;
}

function ownerIsDead(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ESRCH";
	}
}

function closeCreatedLock(input: {
	descriptor: number;
	lockPath: string;
	owner: LockOwner;
	failedWrite?: boolean;
}): void {
	const { descriptor, lockPath, owner, failedWrite } = input;
	try {
		const held = fstatSync(descriptor);
		const current = lstatSync(lockPath, { throwIfNoEntry: false });
		const currentOwner = readOwner(lockPath);
		if (
			current?.isFile() &&
			current.dev === held.dev &&
			current.ino === held.ino &&
			(currentOwner?.token === owner.token || (failedWrite && !currentOwner))
		)
			unlinkSync(lockPath);
	} catch {
		// 不删除已由其他 owner 替换的锁，也不覆盖原始操作结果。
	} finally {
		closeSync(descriptor);
	}
}

export function withTaskLock<T>(taskPath: string, operation: () => T): T {
	const lockPath = `${taskPath}.lock`;
	const owner: LockOwner = {
		pid: process.pid,
		acquired_at: new Date().toISOString(),
		token: randomUUID(),
	};
	let descriptor: number | undefined;
	try {
		descriptor = openSync(lockPath, "wx", 0o600);
		writeSync(descriptor, JSON.stringify(owner));
	} catch (error) {
		if (descriptor !== undefined) {
			closeCreatedLock({ descriptor, lockPath, owner, failedWrite: true });
			throw error;
		}
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		const existingOwner = readOwner(lockPath);
		if (existingOwner && ownerIsDead(existingOwner.pid))
			throw new Error("TASK_STATE_STALE");
		throw new Error("TASK_STATE_BUSY");
	}
	try {
		return operation();
	} finally {
		closeSync(descriptor);
		try {
			if (readOwner(lockPath)?.token === owner.token) unlinkSync(lockPath);
		} catch {
			// 被外部清理或替换时不覆盖原始操作结果，也不删除新 owner 的锁。
		}
	}
}
