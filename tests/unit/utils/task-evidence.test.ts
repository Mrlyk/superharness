import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { renderVerifiedRevisionSet } from "../../../src/utils/revision-set.js";
import {
	type TaskEvidenceGit,
	validateTaskEvidence,
} from "../../../src/utils/task-evidence.js";

const tempDirs: string[] = [];
const verifiedHead = "a".repeat(40);
const evidenceOne = "b".repeat(40);
const evidenceTwo = "c".repeat(40);

function makeProject(taskId = "07-29-demo"): string {
	const projectDir = mkdtempSync(join(tmpdir(), "sh-evidence-"));
	tempDirs.push(projectDir);
	const taskDir = join(projectDir, ".superharness", "tasks", taskId);
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		join(taskDir, "verification.md"),
		`# Verification\n\n- Verified Implementation HEAD: ${verifiedHead}\n`,
	);
	return projectDir;
}

function gitFixture(
	pathsByCommit: Record<string, string[]>,
	currentHead = evidenceTwo,
): TaskEvidenceGit {
	return {
		run(args) {
			if (args[0] === "rev-parse" && args[1] === "HEAD") return currentHead;
			if (args[0] === "rev-parse") return verifiedHead;
			if (args[0] === "merge-base") return verifiedHead;
			if (args[0] === "rev-list") return [evidenceOne, evidenceTwo].join("\n");
			if (args[0] === "diff-tree")
				return (pathsByCommit[args.at(-1) ?? ""] ?? []).join("\n");
			throw new Error(`unexpected git command: ${args.join(" ")}`);
		},
	};
}

afterEach(() => {
	for (const dir of tempDirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

describe("task evidence", () => {
	it("accepts every descendant commit when each touches only the three task evidence files", () => {
		const projectDir = makeProject();
		const result = validateTaskEvidence(
			projectDir,
			"07-29-demo",
			gitFixture({
				[evidenceOne]: [".superharness/tasks/07-29-demo/verification.md"],
				[evidenceTwo]: [
					".superharness/tasks/07-29-demo/task.json",
					".superharness/tasks/07-29-demo/trace.jsonl",
				],
			}),
		);

		expect(result).toEqual({
			valid: true,
			verifiedHead,
			currentHead: evidenceTwo,
			checkedCommits: [evidenceOne, evidenceTwo],
			violations: [],
			reason: null,
		});
	});

	it("rejects an intermediate implementation path even when a later commit reverts it", () => {
		const projectDir = makeProject();
		const result = validateTaskEvidence(
			projectDir,
			"07-29-demo",
			gitFixture({
				[evidenceOne]: ["src/commands/task.ts"],
				[evidenceTwo]: ["src/commands/task.ts"],
			}),
		);

		expect(result.valid).toBe(false);
		expect(result.violations).toContainEqual({
			commit: evidenceOne,
			path: "src/commands/task.ts",
		});
	});

	it("rejects a non-ancestor verified head", () => {
		const projectDir = makeProject();
		const git = gitFixture({});
		git.run = (args) => {
			if (args[0] === "rev-parse" && args[1] === "HEAD") return evidenceTwo;
			if (args[0] === "rev-parse") return verifiedHead;
			if (args[0] === "merge-base") return "d".repeat(40);
			throw new Error(`unexpected git command: ${args.join(" ")}`);
		};

		const result = validateTaskEvidence(projectDir, "07-29-demo", git);

		expect(result).toMatchObject({
			valid: false,
			reason: "verified head is not an ancestor of HEAD",
		});
	});

	it("rejects evidence when an external repository no longer matches its verified HEAD", () => {
		const projectDir = makeProject();
		const taskDir = join(projectDir, ".superharness", "tasks", "07-29-demo");
		writeFileSync(
			join(taskDir, "verification.md"),
			renderVerifiedRevisionSet("# Verification\n", {
				primary_repo: "primary",
				repositories: {
					primary: { path: ".", head: verifiedHead },
					backend: { path: "../backend", head: "d".repeat(40) },
				},
			}),
		);
		const git = gitFixture({});
		git.run = (args, cwd) => {
			if (args[0] === "rev-parse" && args[1] === "HEAD")
				return cwd.endsWith("backend") ? "e".repeat(40) : evidenceTwo;
			if (args[0] === "rev-parse") return args[2]?.slice(0, 40) ?? verifiedHead;
			if (args[0] === "merge-base") return verifiedHead;
			throw new Error(`unexpected git command: ${args.join(" ")}`);
		};

		expect(validateTaskEvidence(projectDir, "07-29-demo", git)).toMatchObject({
			valid: false,
			reason: "repository HEAD drift: backend",
		});
	});
});
