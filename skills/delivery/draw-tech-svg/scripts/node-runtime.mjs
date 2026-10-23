// Canonical helper; synchronized into portable skills by sync-node-runtime.mjs.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export function dependencyRoot(moduleUrl) {
	const source = dirname(dirname(fileURLToPath(moduleUrl)));
	const manifest = readFileSync(join(source, "package.json"));
	const lock = readFileSync(join(source, "package-lock.json"));
	const digest = createHash("sha256")
		.update(manifest)
		.update(lock)
		.update(`${process.platform}/${process.arch}/${process.versions.modules}`)
		.digest("hex");
	const base =
		process.env.SUPERHARNESS_NODE_HOME ||
		join(
			process.env.SUPERHARNESS_HOME ||
				join(homedir(), ".local/share/superharness"),
			"tools/node",
		);
	return { source, root: join(base, digest), manifest, lock };
}

function contentsHash(root) {
	const hash = createHash("sha256");
	function walk(directory) {
		for (const name of readdirSync(directory).sort()) {
			const path = join(directory, name);
			const stat = lstatSync(path);
			hash.update(path.slice(root.length));
			if (stat.isSymbolicLink()) hash.update(readlinkSync(path));
			else if (stat.isDirectory()) walk(path);
			else hash.update(readFileSync(path));
		}
	}
	if (existsSync(root)) walk(root);
	return hash.digest("hex");
}
function ready(context) {
	try {
		return (
			readFileSync(join(context.root, "package.json")).equals(
				context.manifest,
			) &&
			readFileSync(join(context.root, "package-lock.json")).equals(
				context.lock,
			) &&
			readFileSync(join(context.root, ".ready"), "utf8") ===
				contentsHash(join(context.root, "node_modules"))
		);
	} catch {
		return false;
	}
}
function readOwner(path) {
	try {
		return JSON.parse(readFileSync(join(path, "owner.json"), "utf8"));
	} catch {
		return null;
	}
}
function writeOwner(path, owner) {
	const temporary = join(path, `owner-${owner.pid}-${owner.id}.tmp`);
	writeFileSync(temporary, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
	renameSync(temporary, join(path, "owner.json"));
}
function invalidOwnerBusy(path, stat) {
	if (Date.now() - stat.mtimeMs < 60000) return true;
	return readdirSync(path).some((name) => {
		if (name === "owner.json") return false;
		const match = /^owner-(\d+)-[a-f0-9-]+\.tmp$/.exec(name);
		return !match || alive(Number(match[1]));
	});
}
function alive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code !== "ESRCH";
	}
}
function recoverLock(path) {
	try {
		const stat = lstatSync(path);
		if (!stat.isDirectory() || stat.isSymbolicLink()) return;
		const owner = readOwner(path);
		if (
			owner
				? alive(owner.pid) || alive(owner.childPid)
				: invalidOwnerBusy(path, stat)
		)
			return;
		const retired = `${path}.retired-${randomUUID()}`;
		renameSync(path, retired);
		if (JSON.stringify(readOwner(retired)) !== JSON.stringify(owner)) {
			if (!existsSync(path)) renameSync(retired, path);
			return;
		}
		rmSync(retired, { recursive: true, force: true });
	} catch {}
}
async function install(context) {
	mkdirSync(dirname(context.root), { recursive: true });
	const lockPath = `${context.root}.lock`;
	const owner = { id: randomUUID(), pid: process.pid };
	const deadline = Date.now() + 120000;
	while (true) {
		if (ready(context)) return;
		try {
			mkdirSync(lockPath);
			writeOwner(lockPath, owner);
			break;
		} catch (error) {
			if (error.code !== "EEXIST") throw error;
			recoverLock(lockPath);
			if (Date.now() > deadline)
				throw new Error(`Node dependency install is locked: ${lockPath}`);
			await setTimeout(200);
		}
	}
	const owns = () => readOwner(lockPath)?.id === owner.id;
	let staging;
	const backup = `${context.root}.replaced-${owner.id}`;
	try {
		if (ready(context)) return;
		staging = mkdtempSync(`${context.root}.stage-`);
		writeFileSync(join(staging, "package.json"), context.manifest);
		writeFileSync(join(staging, "package-lock.json"), context.lock);
		console.error("Superharness · 安装技能 Node.js 依赖（首次使用或修复缓存）");
		await new Promise((resolve, reject) => {
			const npmCli =
				process.env.npm_execpath ||
				join(
					dirname(process.execPath),
					process.platform === "win32"
						? "node_modules/npm/bin/npm-cli.js"
						: "../lib/node_modules/npm/bin/npm-cli.js",
				);
			const localNpm = existsSync(npmCli);
			const command = localNpm ? process.execPath : "npm";
			const args = [
				...(localNpm ? [npmCli] : []),
				"ci",
				"--ignore-scripts",
				"--no-audit",
				"--no-fund",
				"--cache",
				join(dirname(context.root), "npm-cache"),
			];
			const child = spawn(command, args, {
				cwd: staging,
				stdio: ["ignore", "ignore", "pipe"],
			});
			if (child.pid) {
				owner.childPid = child.pid;
				if (owns()) writeOwner(lockPath, owner);
			}
			child.stderr?.resume();
			child.once("error", reject);
			child.once("close", (code) =>
				code === 0
					? resolve()
					: reject(
							new Error(
								`Node dependency install failed (${code}); check npm registry connectivity`,
							),
						),
			);
		});
		if (!owns()) throw new Error("Node dependency install ownership changed");
		writeFileSync(
			join(staging, ".ready"),
			contentsHash(join(staging, "node_modules")),
		);
		if (existsSync(context.root)) renameSync(context.root, backup);
		try {
			renameSync(staging, context.root);
		} catch (error) {
			if (existsSync(backup)) renameSync(backup, context.root);
			throw error;
		}
		rmSync(backup, { recursive: true, force: true });
	} finally {
		if (staging) rmSync(staging, { recursive: true, force: true });
		if (owns()) rmSync(lockPath, { recursive: true, force: true });
	}
}
export async function loadDependencies(moduleUrl, names, options = {}) {
	const context = dependencyRoot(moduleUrl);
	if (!ready(context)) {
		if (options.checkOnly)
			throw new Error(
				"Node dependencies unavailable; run node scripts/setup.mjs",
			);
		await install(context);
	}
	const require = createRequire(join(context.root, "package.json"));
	return Promise.all(
		names.map((name) => import(pathToFileURL(require.resolve(name)).href)),
	);
}
