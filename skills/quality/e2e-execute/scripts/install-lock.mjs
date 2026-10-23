import { randomUUID } from "node:crypto";
import {
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

function livingClaims(directory) {
	const claims = [];
	for (const name of readdirSync(directory)) {
		if (!/^claim-[\w-]+\.json$/.test(name)) continue;
		const path = join(directory, name);
		let owner;
		try {
			owner = JSON.parse(readFileSync(path, "utf8"));
		} catch (error) {
			if (error.code === "ENOENT") continue;
			throw error;
		}
		if (
			owner.host !== hostname() ||
			!Number.isSafeInteger(owner.pid) ||
			owner.pid < 1 ||
			!Number.isSafeInteger(owner.ticket) ||
			owner.ticket < 0 ||
			typeof owner.choosing !== "boolean" ||
			name !== `claim-${owner.token}.json`
		)
			throw new Error(`无法核实安装进程：${path}`);
		try {
			process.kill(owner.pid, 0);
		} catch (error) {
			if (error.code === "ESRCH") {
				// Unique names are never reused by another owner, including during recovery.
				rmSync(path, { force: true });
				continue;
			}
		}
		claims.push(owner);
	}
	return claims;
}

// Local-process bakery lock. Each contender atomically publishes its own claim;
// no contender deletes or renames a shared path that a new owner may have acquired.
// Algorithm: https://lamport.azurewebsites.net/pubs/bakery.pdf
export async function acquireInstallLock(workspace, options = {}) {
	const directory = join(workspace, ".install-lock");
	mkdirSync(directory, { recursive: true });
	const token = randomUUID();
	const path = join(directory, `claim-${token}.json`);
	const temporary = `${path}.tmp`;
	const owner = {
		token,
		host: hostname(),
		pid: process.pid,
		choosing: true,
		ticket: 0,
	};
	const publish = () => {
		writeFileSync(temporary, JSON.stringify(owner));
		renameSync(temporary, path);
	};
	const release = () => {
		rmSync(path, { force: true });
		rmSync(temporary, { force: true });
	};
	try {
		publish();
		owner.ticket =
			1 + Math.max(0, ...livingClaims(directory).map((item) => item.ticket));
		owner.choosing = false;
		publish();
		const deadline = Date.now() + (options.timeoutMs ?? 10000);
		while (true) {
			const blocked = livingClaims(directory).some(
				(item) =>
					item.token !== token &&
					(item.choosing ||
						item.ticket < owner.ticket ||
						(item.ticket === owner.ticket && item.token < token)),
			);
			if (!blocked) return release;
			if (Date.now() >= deadline)
				throw new Error(`另一安装进程仍在运行：${workspace}`);
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	} catch (error) {
		release();
		throw error;
	}
}
