import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "node-skill-runtime-"));
	const skill = join(root, "skill");
	mkdirSync(join(skill, "scripts"), { recursive: true });
	const pkg = { name: "runtime-fixture", version: "1.0.0", private: true };
	writeFileSync(join(skill, "package.json"), JSON.stringify(pkg));
	writeFileSync(
		join(skill, "package-lock.json"),
		JSON.stringify({
			name: pkg.name,
			version: pkg.version,
			lockfileVersion: 3,
			packages: { "": pkg },
		}),
	);
	const module = new URL("../scripts/skill-node-runtime.mjs", import.meta.url)
		.href;
	const probe = join(skill, "scripts/probe.mjs");
	writeFileSync(
		probe,
		`import {loadDependencies,dependencyRoot} from ${JSON.stringify(module)};await loadDependencies(import.meta.url,[]);console.log(JSON.stringify(dependencyRoot(import.meta.url).root));`,
	);
	return {
		root,
		skill,
		probe,
		env: { ...process.env, SUPERHARNESS_NODE_HOME: join(root, "cache") },
	};
}
function run(f) {
	return spawnSync(process.execPath, [f.probe], {
		env: f.env,
		encoding: "utf8",
		timeout: 20000,
	});
}
test("portable dependencies recover a killed installation and corrupt cache outside the skill", async () => {
	const f = fixture();
	let processHandle;
	try {
		const fake = join(f.root, "waiting-npm.mjs");
		writeFileSync(fake, "setInterval(()=>{},1000);");
		processHandle = spawn(process.execPath, [f.probe], {
			env: { ...f.env, npm_execpath: fake },
			stdio: "ignore",
		});
		let owner;
		const deadline = Date.now() + 10000;
		while (Date.now() < deadline) {
			const cache = join(f.root, "cache");
			if (existsSync(cache)) {
				const lock = readdirSync(cache).find((n) => n.endsWith(".lock"));
				if (lock) {
					try {
						owner = JSON.parse(readFileSync(join(cache, lock, "owner.json")));
					} catch {}
					if (owner?.childPid) break;
				}
			}
			await setTimeout(50);
		}
		assert.ok(owner?.childPid, "npm child must be running");
		const closed = new Promise((resolve) =>
			processHandle.once("close", resolve),
		);
		processHandle.kill("SIGKILL");
		process.kill(owner.childPid, "SIGKILL");
		await closed;
		await setTimeout(100);
		const retry = run(f);
		assert.equal(retry.status, 0, retry.stderr);
		const cache = JSON.parse(retry.stdout);
		mkdirSync(join(cache, "node_modules"), { recursive: true });
		writeFileSync(join(cache, "node_modules/tampered.js"), "modified");
		const repaired = run(f);
		assert.equal(repaired.status, 0, repaired.stderr);
		assert.equal(existsSync(join(cache, "node_modules/tampered.js")), false);
		assert.deepEqual(readdirSync(f.skill).sort(), [
			"package-lock.json",
			"package.json",
			"scripts",
		]);
		assert.ok(
			!readdirSync(join(f.root, "cache")).some((n) => n.endsWith(".lock")),
		);
	} finally {
		processHandle?.kill("SIGKILL");
		rmSync(f.root, { recursive: true, force: true });
	}
});

test("truncated abandoned owner metadata is recoverable after the grace period", () => {
	const f = fixture();
	try {
		const first = run(f);
		assert.equal(first.status, 0, first.stderr);
		const cache = JSON.parse(first.stdout);
		rmSync(join(cache, ".ready"));
		const lock = `${cache}.lock`;
		mkdirSync(lock);
		writeFileSync(join(lock, "owner.json"), '{"pid":');
		const old = new Date(Date.now() - 120000);
		utimesSync(lock, old, old);
		const retry = run(f);
		assert.equal(retry.status, 0, retry.stderr);
		assert.equal(existsSync(lock), false);
	} finally {
		rmSync(f.root, { recursive: true, force: true });
	}
});
