import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { InstallContext } from "./state.js";
import { acquireSyncLease } from "./sync-lease.js";
import { recoverInstallTransaction } from "./transaction.js";

/** 同一用户的安装管理串行提交，避免并发安装覆盖彼此的归属清单。 */
export function withInstallLock<T>(
	context: InstallContext,
	action: () => T,
): T {
	mkdirSync(context.stateDir, { recursive: true });
	const path = join(context.stateDir, "install.lock");
	const acquired = acquireSyncLease(path);
	if (!acquired.lease)
		throw new Error(
			`已有安装正在进行或锁需要检查（${acquired.reason}）: ${path}`,
		);
	try {
		recoverInstallTransaction(context);
		return action();
	} finally {
		acquired.lease.close();
	}
}
