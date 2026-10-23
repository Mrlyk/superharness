import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	installSelection,
	removeSelection,
} from "../../../src/toolkit/install.js";
import {
	manifestPath,
	readManifest,
	treeDigest,
	writeJson,
} from "../../../src/toolkit/state.js";

const roots: string[] = [];
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "sh-platform-isolation-"));
	roots.push(root);
	const packageRoot = join(root, "package");
	const source = join(packageRoot, "skills", "productivity", "fixture-map");
	mkdirSync(source, { recursive: true });
	writeFileSync(
		join(source, "SKILL.md"),
		"---\nname: fixture-map\ndescription: Discover workspace relationships.\nrequires: []\n---\nRead the local workspace map.\n",
	);
	writeFileSync(join(packageRoot, "package.json"), '{"version":"3.2.1"}');
	return {
		packageRoot,
		projectDir: join(root, "project"),
		userDir: join(root, "user"),
		stateDir: join(root, "state"),
		scope: "project" as const,
		platforms: ["codex", "qoder", "cursor"] as const,
		skills: ["fixture-map"],
	};
}
function legacyFixture(input: ReturnType<typeof fixture>) {
	const legacy = join(
		input.projectDir,
		".agents",
		"skills",
		"superharness-fixture-map",
	);
	mkdirSync(legacy, { recursive: true });
	writeFileSync(
		join(legacy, "SKILL.md"),
		"Legacy Codex-specific observation command",
	);
	mkdirSync(join(input.projectDir, ".superharness"), { recursive: true });
	writeFileSync(
		join(input.projectDir, ".superharness", "skills.json"),
		JSON.stringify({
			schema_version: "toolkit-install/v1",
			skills: [
				{
					name: "fixture-map",
					platform: "codex",
					version: "3.2.0",
					digest: treeDigest(legacy),
					requiredBy: ["fixture-map"],
				},
			],
		}),
	);
	return legacy;
}
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});
describe("shared skill migration and platform isolation", () => {
	it("keeps Cursor installation separate from Codex and Qoder", () => {
		const input = fixture();
		installSelection(input);
		const shared = readFileSync(
			join(
				input.projectDir,
				".agents/skills/superharness-fixture-map/SKILL.md",
			),
			"utf8",
		);
		const cursor = readFileSync(
			join(
				input.projectDir,
				".cursor/skills/superharness-fixture-map/SKILL.md",
			),
			"utf8",
		);
		expect(shared).not.toContain("observe skill");
		expect(cursor).not.toContain("observe skill");
	});
	it("replaces the owned 3.2.0 shared copy with neutral instructions", () => {
		const input = fixture();
		const legacy = legacyFixture(input);
		installSelection(input);
		expect(readFileSync(join(legacy, "SKILL.md"), "utf8")).toContain(
			"Read the local workspace map.",
		);
		expect(existsSync(join(input.projectDir, ".codex/skills"))).toBe(false);
	});
	it("preserves edited legacy skills and fails before writing other platforms", () => {
		const input = fixture();
		const legacy = legacyFixture(input);
		writeFileSync(join(legacy, "SKILL.md"), "User edits");
		expect(() => installSelection(input)).toThrow("修改");
		expect(readFileSync(join(legacy, "SKILL.md"), "utf8")).toBe("User edits");
		expect(existsSync(join(input.projectDir, ".cursor/skills"))).toBe(false);
	});
	it("can remove an owned pre-migration Codex skill", () => {
		const input = fixture();
		const legacy = legacyFixture(input);
		removeSelection({ ...input, platforms: ["codex"] });
		expect(existsSync(legacy)).toBe(false);
	});
	it("preserves an unowned same-content shared destination during native migration", () => {
		const input = fixture();
		const shared = legacyFixture(input);
		const native = join(
			input.projectDir,
			".codex/skills/superharness-fixture-map",
		);
		cpSync(shared, native, { recursive: true });
		const manifest = readManifest(input);
		manifest.skills[0].layout = "native";
		writeJson(manifestPath(input), manifest);
		expect(() => installSelection(input)).toThrow("保留");
		expect(existsSync(native)).toBe(true);
		expect(readFileSync(join(shared, "SKILL.md"), "utf8")).toBe(
			"Legacy Codex-specific observation command",
		);
	});
	it("never deletes an unowned private copy after a shared install", () => {
		const input = fixture();
		installSelection(input);
		const privateCopy = join(
			input.projectDir,
			".codex/skills/superharness-fixture-map",
		);
		const shared = join(
			input.projectDir,
			".agents/skills/superharness-fixture-map",
		);
		cpSync(shared, privateCopy, { recursive: true });
		installSelection(input);
		removeSelection({ ...input, platforms: ["codex", "qoder"] });
		expect(existsSync(privateCopy)).toBe(true);
		expect(existsSync(shared)).toBe(false);
	});
});
