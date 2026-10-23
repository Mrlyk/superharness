import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

// 已废弃的托管 agent 名（不含扩展名）。各平台的 agents 目录可能混有用户自建 agent，
// 不能整目录清空，只能精确删除这些已知废弃文件。
// 维护义务：agent 安装是增量覆盖复制，从 agents/ 删除任何托管 agent 时，
// 必须同步把名字加进本清单，否则已安装项目会永久残留孤儿 agent。
export const LEGACY_AGENT_NAMES = [
	"spec-reviewer",
	"code-reviewer",
	"task-review-shard",
	"task-reviewer",
	"implement",
	"debug",
];

const KNOWN_MANAGED_AGENT_HASHES = new Set([
	"069fde93778054e9626a748eda263d377780a372b0664572c2662d712e072253",
	"d4b9ca41ae5a5e13da9d05b90c5258046b391fe17aec2d5ecf0bdda336c20715",
]);

function canRemoveManagedAgent(path: string): boolean {
	if (!existsSync(path)) return false;
	try {
		const content = readFileSync(path);
		return (
			content.toString("utf-8").includes("managed-by: superharness") ||
			KNOWN_MANAGED_AGENT_HASHES.has(
				createHash("sha256").update(content).digest("hex"),
			)
		);
	} catch {
		return false;
	}
}

/** 在指定 agents 目录下精确删除已废弃的托管 agent 文件（用户自建文件不动）。ext 按平台格式传入。 */
export function removeLegacyAgentFiles(agentsDir: string, ext = ".md"): void {
	for (const legacyName of LEGACY_AGENT_NAMES) {
		const path = join(agentsDir, `${legacyName}${ext}`);
		if (canRemoveManagedAgent(path)) rmSync(path, { force: true });
	}
}
