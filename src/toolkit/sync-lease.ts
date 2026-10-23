import { randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { writeJson } from "./state.js";

interface Owner {
	id: string;
	pid: number;
	heartbeat: number;
}
const LEASE_MS = 60_000;
export interface SyncLease {
	owns: () => boolean;
	close: () => void;
}
function readOwner(directory: string): Owner | null {
	try {
		const value = JSON.parse(
			readFileSync(join(directory, "owner.json"), "utf-8"),
		) as Owner;
		return typeof value.id === "string" &&
			Number.isInteger(value.pid) &&
			value.pid > 0 &&
			Number.isFinite(value.heartbeat)
			? value
			: null;
	} catch {
		return null;
	}
}
function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ESRCH";
	}
}
function retireStaleLock(directory: string): "retired" | "busy" | "stale-lock" {
	const stat = lstatSync(directory);
	if (!stat.isDirectory() || stat.isSymbolicLink()) return "stale-lock";
	const owner = readOwner(directory);
	if (owner && alive(owner.pid))
		return Date.now() - owner.heartbeat >= LEASE_MS ? "stale-lock" : "busy";
	if (
		!owner &&
		(Date.now() - stat.mtimeMs < LEASE_MS || readdirSync(directory).length > 0)
	)
		return Date.now() - stat.mtimeMs < LEASE_MS ? "busy" : "stale-lock";
	const retired = `${directory}.retired-${randomUUID()}`;
	renameSync(directory, retired);
	// 重命名后再次核对代次，避免回收期间新出现的持有者被当成旧锁删除。
	if (JSON.stringify(readOwner(retired)) !== JSON.stringify(owner)) {
		if (!existsSync(directory)) renameSync(retired, directory);
		return "busy";
	}
	rmSync(retired, { recursive: true, force: true });
	return "retired";
}

export function acquireSyncLease(directory: string): {
	lease?: SyncLease;
	reason?: "busy" | "stale-lock";
} {
	try {
		mkdirSync(directory);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		let result: ReturnType<typeof retireStaleLock>;
		try {
			result = retireStaleLock(directory);
		} catch {
			return { reason: "busy" };
		}
		if (result !== "retired") return { reason: result };
		try {
			mkdirSync(directory);
		} catch {
			return { reason: "busy" };
		}
	}
	const owner: Owner = {
		id: randomUUID(),
		pid: process.pid,
		heartbeat: Date.now(),
	};
	const path = join(directory, "owner.json");
	try {
		writeFileSync(path, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
	} catch {
		return { reason: "busy" };
	}
	const owns = () => readOwner(directory)?.id === owner.id;
	const timer = setInterval(() => {
		try {
			if (owns()) writeJson(path, { ...owner, heartbeat: Date.now() });
		} catch {
			/* 所有权不明时不覆盖。 */
		}
	}, 5_000);
	timer.unref();
	return {
		lease: {
			owns,
			close: () => {
				clearInterval(timer);
				if (owns()) rmSync(directory, { recursive: true, force: true });
			},
		},
	};
}
