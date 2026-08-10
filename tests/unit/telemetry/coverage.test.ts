import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	incrementalCoverage,
	lcovTotalCoverage,
	parseLcov,
} from "../../../src/telemetry/coverage.js";

const FIXTURES_DIR = join(__dirname, "fixtures");
const LCOV_PATH = join(FIXTURES_DIR, "lcov.info");

describe("parseLcov", () => {
	it("解析 DA 记录为 file -> 已覆盖行号集合（hit>0）", () => {
		const covered = parseLcov(LCOV_PATH);

		// src/a.js: DA 1,1 / 2,3 / 3,0 / 4,2 → 命中行 {1,2,4}
		expect(covered.get("src/a.js")).toEqual(new Set([1, 2, 4]));
		// src/b.js: DA 1,5 / 2,0 → 命中行 {1}
		expect(covered.get("src/b.js")).toEqual(new Set([1]));
	});

	it("文件不存在返回空 Map", () => {
		const covered = parseLcov(join(FIXTURES_DIR, "missing-lcov.info"));
		expect(covered.size).toBe(0);
	});
});

describe("lcovTotalCoverage", () => {
	it("跨 SF 记录累加 LH/LF 求百分比", () => {
		// a: LH=3 LF=4；b: LH=1 LF=2 → 合计 4/6 = 66.6666...% → 66.67
		expect(lcovTotalCoverage(LCOV_PATH)).toBe(66.67);
	});
});

describe("incrementalCoverage", () => {
	let repoDir: string;
	let workDir: string;
	let baseSha: string;

	function git(args: string[], env?: Record<string, string>): void {
		execFileSync("git", ["-C", repoDir, ...args], {
			env: { ...process.env, ...env },
		});
	}

	beforeEach(() => {
		workDir = mkdtempSync(join(tmpdir(), "sh-telemetry-coverage-"));
		repoDir = join(workDir, "repo");
		mkdirSync(repoDir, { recursive: true });
		git(["init", "-q", "-b", "main"]);
		git(["config", "user.email", "test@example.com"]);
		git(["config", "user.name", "Test"]);

		writeFileSync(join(repoDir, "README.md"), "base\n");
		git(["add", "-A"]);
		git(["commit", "-m", "base"], {
			GIT_AUTHOR_DATE: "2026-07-01T08:00:00Z",
			GIT_COMMITTER_DATE: "2026-07-01T08:00:00Z",
		});
		baseSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
			encoding: "utf-8",
		}).trim();

		// 新增 src/a.js 4 行，对齐 lcov fixture 的行号 1-4（命中 {1,2,4} 共 3 行）。
		mkdirSync(join(repoDir, "src"), { recursive: true });
		writeFileSync(join(repoDir, "src", "a.js"), "1\n2\n3\n4\n");
		git(["add", "-A"]);
		git(["commit", "-m", "add a.js"], {
			GIT_AUTHOR_DATE: "2026-07-01T08:10:00Z",
			GIT_COMMITTER_DATE: "2026-07-01T08:10:00Z",
		});
	});

	afterEach(() => {
		rmSync(workDir, { recursive: true, force: true });
	});

	it("新增 4 行其中 3 行被 lcov 覆盖 → 75", () => {
		const covered = parseLcov(LCOV_PATH);
		const result = incrementalCoverage({ repoDir, baseSha, covered });
		expect(result).toBe(75);
	});

	it("绝对路径 SF 记录按 repoDir 归一后仍正确求交集 → 75", () => {
		// vitest/c8/jest 输出的 lcov SF 是绝对路径；归一失败会得到自信的 0。
		const absLcovPath = join(workDir, "abs-lcov.info");
		writeFileSync(
			absLcovPath,
			[
				`SF:${join(repoDir, "src", "a.js")}`,
				"DA:1,1",
				"DA:2,3",
				"DA:3,0",
				"DA:4,2",
				"LF:4",
				"LH:3",
				"end_of_record",
				"",
			].join("\n"),
		);
		const covered = parseLcov(absLcovPath, repoDir);
		expect(covered.get("src/a.js")).toEqual(new Set([1, 2, 4]));
		const result = incrementalCoverage({ repoDir, baseSha, covered });
		expect(result).toBe(75);
	});

	it("headSha 限定 diff 终点：忽略 head 之后的提交", () => {
		const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
			encoding: "utf-8",
		}).trim();
		// head 之后再加一笔未覆盖的提交；带 headSha 时不应计入。
		writeFileSync(join(repoDir, "src", "c.js"), "x\ny\n");
		git(["add", "-A"]);
		git(["commit", "-m", "add c.js"], {
			GIT_AUTHOR_DATE: "2026-07-01T08:20:00Z",
			GIT_COMMITTER_DATE: "2026-07-01T08:20:00Z",
		});
		const covered = parseLcov(LCOV_PATH);
		expect(incrementalCoverage({ repoDir, baseSha, headSha, covered })).toBe(
			75,
		);
		// 缺省 HEAD 则计入 c.js 的 2 行未覆盖新增：3/6 → 50
		expect(incrementalCoverage({ repoDir, baseSha, covered })).toBe(50);
	});

	it("diff 文件在 lcov 中零命中时返回 null 而非 0", () => {
		// covered 只含与 diff 完全不相交的文件（路径未对齐场景），不得得出自信的 0。
		const covered = new Map([["unrelated/z.js", new Set([1, 2])]]);
		expect(incrementalCoverage({ repoDir, baseSha, covered })).toBeNull();
	});

	it("base..HEAD 无新增行返回 null", () => {
		const headSha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
			encoding: "utf-8",
		}).trim();
		const covered = parseLcov(LCOV_PATH);
		const result = incrementalCoverage({
			repoDir,
			baseSha: headSha,
			covered,
		});
		expect(result).toBeNull();
	});
});
