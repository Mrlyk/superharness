import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { runProcess } from "./process.mjs";

const npmVersion = "10.9.4";
const npmIntegrity =
	"OnUG836FwboQIbqtefDNlyR0gTHzIfwRfE3DuiNewBvnMnWEpB0VEXwBlFVgqpNzIgYo/MHh3d2Hel/pszapAA==";

// The static SH installer only needs Node, curl and tar. Bootstrap npm privately;
// never require a global npm or change the user's package-manager installation.
export async function prepareNpm(
	workspace,
	output = (text) => process.stderr.write(text),
) {
	const root = join(workspace, ".npm-runtime");
	const target = join(root, `npm-${npmVersion}`);
	const cli = join(target, "bin/npm-cli.js");
	if (existsSync(cli)) {
		const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
		if (pkg.version === npmVersion) return cli;
		throw new Error(`私有 npm 版本不符，已保留：${target}`);
	}
	mkdirSync(root, { recursive: true });
	const stage = mkdtempSync(join(root, "download-"));
	try {
		output(`Superharness · 准备私有 npm ${npmVersion}\n`);
		const response = await fetch(
			`https://registry.npmjs.org/npm/-/npm-${npmVersion}.tgz`,
			{
				signal: AbortSignal.timeout(180000),
			},
		);
		if (!response.ok) throw new Error(`npm 下载失败：HTTP ${response.status}`);
		const archive = Buffer.from(await response.arrayBuffer());
		if (createHash("sha512").update(archive).digest("base64") !== npmIntegrity)
			throw new Error("npm 下载完整性校验失败");
		const path = join(stage, "npm.tgz");
		writeFileSync(path, archive, { mode: 0o600 });
		const result = await runProcess({
			command: "tar",
			args: ["-xzf", path, "-C", stage],
			cwd: stage,
			env: process.env,
			timeoutMs: 30000,
		});
		if (result.code !== 0 || result.error)
			throw new Error(`npm 解压失败：${result.error || result.log}`);
		renameSync(join(stage, "package"), target);
		return cli;
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
