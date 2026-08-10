import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type RevisionSet,
	readVerifiedRevisionSet,
	renderVerifiedRevisionSet,
	validateRevisionSet,
} from "../../../src/utils/revision-set.js";

const TMP_DIR = join(__dirname, "__revision_set_test_tmp__");
const primaryHead = "a".repeat(40);
const frontendHead = "b".repeat(40);
const backendHead = "c".repeat(40);

const revisionSet: RevisionSet = {
	primary_repo: "primary",
	repositories: {
		primary: { path: ".", head: primaryHead },
		frontend: { path: "../frontend", head: frontendHead },
		backend: { path: "../backend", head: backendHead },
	},
};

beforeEach(() => mkdirSync(TMP_DIR, { recursive: true }));
afterEach(() => rmSync(TMP_DIR, { recursive: true, force: true }));

describe("verified revision set", () => {
	it("reads a legacy single-repository verified head as the primary revision", () => {
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${primaryHead}\n`,
		);

		expect(readVerifiedRevisionSet(TMP_DIR)).toEqual({
			primary_repo: "primary",
			repositories: { primary: { path: ".", head: primaryHead } },
		});
	});

	it("renders repositories in stable id order and rejects any repository HEAD drift", () => {
		const content = renderVerifiedRevisionSet("# Verification\n", revisionSet);
		writeFileSync(join(TMP_DIR, "verification.md"), content);

		expect(content.indexOf("backend:")).toBeLessThan(
			content.indexOf("frontend:"),
		);
		expect(readVerifiedRevisionSet(TMP_DIR)).toEqual(revisionSet);
		expect(
			validateRevisionSet({
				revisionSet,
				currentHeads: {
					primary: primaryHead,
					frontend: frontendHead,
					backend: backendHead,
				},
			}),
		).toEqual({ valid: true, driftedRepositories: [] });
		expect(
			validateRevisionSet({
				revisionSet,
				currentHeads: {
					primary: primaryHead,
					frontend: "d".repeat(40),
					backend: backendHead,
				},
			}),
		).toEqual({ valid: false, driftedRepositories: ["frontend"] });
	});

	it("reads the documented repository-heads schema without a blank separator", () => {
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${primaryHead}\n## Verified Repository Heads\n\`\`\`yaml\nprimary_repo: primary\nrepositories:\n  primary:\n    path: .\n    head: ${primaryHead}\n  backend:\n    path: ../backend\n    head: ${backendHead}\n\`\`\`\n`,
		);

		expect(readVerifiedRevisionSet(TMP_DIR)).toEqual({
			primary_repo: "primary",
			repositories: {
				backend: { path: "../backend", head: backendHead },
				primary: { path: ".", head: primaryHead },
			},
		});
	});

	it("rejects a malformed repository-heads section instead of silently using legacy mode", () => {
		writeFileSync(
			join(TMP_DIR, "verification.md"),
			`# Verification\n\n- Verified Implementation HEAD: ${primaryHead}\n\n## Verified Repository Heads\n\ninvalid\n`,
		);

		expect(() => readVerifiedRevisionSet(TMP_DIR)).toThrow(
			"verification.md 缺少有效的 repository heads",
		);
	});
});
