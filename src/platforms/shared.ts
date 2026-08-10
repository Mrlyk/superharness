import { rmSync } from "node:fs";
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
];

/** 在指定 agents 目录下精确删除已废弃的托管 agent 文件（用户自建文件不动）。ext 按平台格式传入。 */
export function removeLegacyAgentFiles(agentsDir: string, ext = ".md"): void {
	for (const legacyName of LEGACY_AGENT_NAMES) {
		rmSync(join(agentsDir, `${legacyName}${ext}`), { force: true });
	}
}
