import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

/** repoDir 及其 realpath（macOS /tmp → /private/tmp 等软链场景）作为剥前缀候选。 */
function repoDirCandidates(repoDir?: string): string[] {
	if (!repoDir) return [];
	const candidates = [repoDir];
	try {
		const real = realpathSync(repoDir);
		if (real !== repoDir) candidates.push(real);
	} catch {
		// repoDir 不存在时仅用原值
	}
	return candidates;
}

/**
 * SF 路径归一化为仓库相对路径：vitest/c8/jest 产出的 lcov SF 记录是绝对路径，
 * 需剥掉 repoDir 前缀才能与 git diff 的 `+++ b/<file>` 相对路径求交集；
 * 本就是相对路径的保持原样。
 */
function normalizeSfPath(sfPath: string, repoDirs: string[]): string {
	if (repoDirs.length === 0 || !isAbsolute(sfPath)) return sfPath;
	for (const dir of repoDirs) {
		const rel = relative(dir, sfPath);
		// repoDir 之外的绝对路径（rel 以 .. 开头）不用该候选归一。
		if (!rel.startsWith("..")) return rel.split(sep).join("/");
	}
	return sfPath;
}

/**
 * 解析 lcov.info：返回 file → 已覆盖行号集合（DA 记录中 hit-count > 0 的行）。
 * 传入 repoDir 时把绝对 SF 路径归一为仓库相对路径（见 normalizeSfPath）。
 */
export function parseLcov(
	lcovPath: string,
	repoDir?: string,
): Map<string, Set<number>> {
	const covered = new Map<string, Set<number>>();
	if (!existsSync(lcovPath)) return covered;

	const candidates = repoDirCandidates(repoDir);
	let currentFile: string | null = null;
	for (const rawLine of readFileSync(lcovPath, "utf-8").split("\n")) {
		const line = rawLine.trim();
		if (line.startsWith("SF:")) {
			currentFile = normalizeSfPath(line.slice(3), candidates);
			if (!covered.has(currentFile)) covered.set(currentFile, new Set());
		} else if (line.startsWith("DA:") && currentFile) {
			const [lineNoRaw, hitRaw] = line.slice(3).split(",");
			const lineNo = Number(lineNoRaw);
			const hit = Number(hitRaw);
			if (Number.isFinite(lineNo) && hit > 0) {
				covered.get(currentFile)?.add(lineNo);
			}
		} else if (line === "end_of_record") {
			currentFile = null;
		}
	}
	return covered;
}

/**
 * lcov 全量覆盖率：跨所有 SF 记录累加 LH/LF 求百分比（保留两位小数）。
 * 无任何 LF 记录（空文件或无匹配）返回 null。
 */
export function lcovTotalCoverage(lcovPath: string): number | null {
	if (!existsSync(lcovPath)) return null;

	let sumLh = 0;
	let sumLf = 0;
	for (const rawLine of readFileSync(lcovPath, "utf-8").split("\n")) {
		const line = rawLine.trim();
		if (line.startsWith("LH:")) sumLh += Number(line.slice(3));
		else if (line.startsWith("LF:")) sumLf += Number(line.slice(3));
	}
	if (sumLf === 0) return null;
	return Math.round((sumLh / sumLf) * 10000) / 100;
}

interface AddedLine {
	file: string;
	line: number;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

function parseAddedLines(diffText: string): AddedLine[] {
	const added: AddedLine[] = [];
	let currentFile: string | null = null;
	for (const line of diffText.split("\n")) {
		if (line.startsWith("+++ ")) {
			const path = line.slice(4).trim();
			currentFile = path === "/dev/null" ? null : path.replace(/^b\//, "");
			continue;
		}
		if (!currentFile) continue;
		const hunk = line.match(HUNK_HEADER);
		if (!hunk) continue;
		const start = Number(hunk[1]);
		// 未标注行数默认为 1（git diff 单行 hunk 省略 ,count）；0 表示纯删除，不产出新增行。
		const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
		for (let i = 0; i < count; i++) {
			added.push({ file: currentFile, line: start + i });
		}
	}
	return added;
}

/**
 * 增量覆盖率：git diff base..head（--unified=0）解析出的新增行与 lcov 覆盖行集合求交集比例。
 * headSha 缺省为 HEAD；范围内无新增行返回 null；git 命令失败（如 baseSha 不存在）同样返回 null，不抛出。
 */
export function incrementalCoverage(input: {
	repoDir: string;
	baseSha: string;
	headSha?: string;
	covered: Map<string, Set<number>>;
}): number | null {
	let diffText: string;
	try {
		diffText = execFileSync(
			"git",
			[
				"-C",
				input.repoDir,
				"diff",
				`${input.baseSha}..${input.headSha ?? "HEAD"}`,
				"--unified=0",
			],
			{ encoding: "utf-8" },
		);
	} catch {
		return null;
	}

	const added = parseAddedLines(diffText);
	if (added.length === 0) return null;

	// diff 涉及的文件在 lcov 中一个都不存在 → 视为路径未对齐或无数据，返回 null 而非假 0。
	if (!added.some((item) => input.covered.has(item.file))) return null;

	let coveredCount = 0;
	for (const item of added) {
		if (input.covered.get(item.file)?.has(item.line)) coveredCount++;
	}
	return Math.round((coveredCount / added.length) * 10000) / 100;
}
