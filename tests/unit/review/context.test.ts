import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildReviewContext } from "../../../src/review/context.js";

const tempDirs: string[] = [];

function makeProject(): { projectDir: string; taskDir: string } {
	const projectDir = mkdtempSync(join(tmpdir(), "review-context-"));
	tempDirs.push(projectDir);
	const taskDir = join(projectDir, ".superharness", "tasks", "07-20-demo");
	mkdirSync(taskDir, { recursive: true });
	return { projectDir, taskDir };
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("buildReviewContext", () => {
	it("builds the PRD allowlist from absolute paths and the workflow requirement", () => {
		const { projectDir, taskDir } = makeProject();
		writeFileSync(join(taskDir, "prd.md"), "# PRD\n");
		writeFileSync(join(taskDir, "contract.md"), "# Contract\n");
		writeFileSync(join(taskDir, "task.json"), '{"title":"secret"}\n');
		writeFileSync(
			join(taskDir, "trace.jsonl"),
			`${JSON.stringify({
				ts: "2026-07-20T00:00:00Z",
				phase: "plan",
				event: "workflow:start",
				detail: "用户输入: 增加订单取消能力",
			})}\n`,
		);

		const context = buildReviewContext({
			projectRoot: projectDir,
			taskDir,
			target: "prd",
		});
		const realTaskDir = realpathSync(taskDir);

		expect(context).toEqual({
			target: "prd",
			targetPath: join(realTaskDir, "prd.md"),
			materials: [
				{ role: "prd", path: join(realTaskDir, "prd.md") },
				{ role: "contract", path: join(realTaskDir, "contract.md") },
			],
			originalRequirementSummary: "增加订单取消能力",
		});
		expect(
			context.materials.every((material) => isAbsolute(material.path)),
		).toBe(true);
		expect(JSON.stringify(context)).not.toContain("task.json");
	});

	it("builds the Plan allowlist with every top-level project specification index", () => {
		const { projectDir, taskDir } = makeProject();
		writeFileSync(join(taskDir, "plan.md"), "# Plan\n");
		writeFileSync(join(taskDir, "prd.md"), "# PRD\n");
		writeFileSync(join(taskDir, "contract.md"), "# Contract\n");
		writeFileSync(join(taskDir, "task.json"), '{"title":"secret"}\n');
		const guidesDir = join(projectDir, ".superharness", "spec", "guides");
		const testingDir = join(projectDir, ".superharness", "spec", "testing");
		mkdirSync(guidesDir, { recursive: true });
		mkdirSync(testingDir, { recursive: true });
		writeFileSync(join(guidesDir, "index.md"), "# Guides\n");
		writeFileSync(join(testingDir, "index.md"), "# Testing\n");

		const context = buildReviewContext({
			projectRoot: projectDir,
			taskDir,
			target: "plan",
		});
		const realProjectDir = realpathSync(projectDir);
		const realTaskDir = realpathSync(taskDir);

		expect(context).toEqual({
			target: "plan",
			targetPath: join(realTaskDir, "plan.md"),
			materials: [
				{ role: "plan", path: join(realTaskDir, "plan.md") },
				{ role: "prd", path: join(realTaskDir, "prd.md") },
				{ role: "contract", path: join(realTaskDir, "contract.md") },
				{
					role: "project-spec",
					path: join(
						realProjectDir,
						".superharness",
						"spec",
						"guides",
						"index.md",
					),
				},
				{
					role: "project-spec",
					path: join(
						realProjectDir,
						".superharness",
						"spec",
						"testing",
						"index.md",
					),
				},
			],
		});
		expect(JSON.stringify(context)).not.toContain("task.json");
	});

	it("rejects a project specification index that escapes through a symlink", () => {
		const { projectDir, taskDir } = makeProject();
		writeFileSync(join(taskDir, "plan.md"), "# Plan\n");
		writeFileSync(join(taskDir, "prd.md"), "# PRD\n");
		writeFileSync(join(taskDir, "contract.md"), "# Contract\n");
		const specRoot = join(projectDir, ".superharness", "spec");
		const externalSpec = join(projectDir, "external-spec");
		mkdirSync(specRoot, { recursive: true });
		mkdirSync(externalSpec);
		writeFileSync(join(externalSpec, "index.md"), "# External\n");
		symlinkSync(externalSpec, join(specRoot, "escaped"));

		expect(() =>
			buildReviewContext({ projectRoot: projectDir, taskDir, target: "plan" }),
		).toThrow(/escapes \.superharness\/spec/);
	});
});
