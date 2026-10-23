import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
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
import { updateInstalledSkills } from "../../../src/toolkit/update-selection.js";

import { fakeNpmPath } from "../../helpers/tool-environment.js";
const roots: string[] = [];
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "sh-shared-skills-"));
	roots.push(root);
	const packageRoot = join(root, "package");
	const source = join(packageRoot, "skills/productivity/fixture-map");
	mkdirSync(source, { recursive: true });
	writeFileSync(
		join(source, "SKILL.md"),
		"---\nname: fixture-map\ndescription: Read workspace maps.\nrequires: []\n---\nRead the workspace map.\n",
	);
	writeFileSync(join(packageRoot, "package.json"), '{"version":"3.2.2"}');
	return {
		packageRoot,
		projectDir: join(root, "project"),
		userDir: join(root, "user"),
		stateDir: join(root, "state"),
		scope: "project" as const,
		platforms: ["codex", "qoder"] as const,
		skills: ["fixture-map"],
	};
}
afterEach(() => {
	vi.unstubAllEnvs();
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

it("does not create other host configurations during an unfiltered standalone update", async () => {
	const input = { ...fixture(), platforms: ["codex"] as const };
	installSelection(input);
	await updateInstalledSkills(input, { packageRoot: input.packageRoot });
	for (const directory of [".qoder", ".claude", ".cursor", ".unsupported_host"])
		expect(existsSync(join(input.projectDir, directory))).toBe(false);
});

it("updates MCP dependencies for every registered user of a shared file", () => {
	const input = fixture();
	cpSync(join(process.cwd(), "scripts"), join(input.packageRoot, "scripts"), {
		recursive: true,
	});
	vi.stubEnv("PATH", fakeNpmPath(input.userDir));
	installSelection(input);
	const source = join(
		input.packageRoot,
		"skills/productivity/fixture-map/SKILL.md",
	);
	writeFileSync(
		source,
		readFileSync(source, "utf8").replace(
			"requires: []",
			"requires: []\ntools: [chrome-devtools-mcp]",
		),
	);
	installSelection({ ...input, platforms: ["codex"], updateOnly: true });
	expect(
		readFileSync(join(input.projectDir, ".codex/config.toml"), "utf8"),
	).toContain("mcp_servers.chrome-devtools-mcp");
	expect(
		JSON.parse(readFileSync(join(input.projectDir, ".mcp.json"), "utf8"))
			.mcpServers["chrome-devtools-mcp"].command,
	).toBe(join(input.userDir, "global/bin/chrome-devtools-mcp"));
});

it("releases one host without changing edited shared content and protects the last removal", () => {
	const input = fixture();
	installSelection(input);
	const path = join(
		input.projectDir,
		".agents/skills/superharness-fixture-map/SKILL.md",
	);
	writeFileSync(path, `${readFileSync(path, "utf8")}\nUser edit\n`);
	removeSelection({ ...input, platforms: ["codex"] });
	expect(readFileSync(path, "utf8")).toContain("User edit");
	expect(readManifest(input).skills.map((skill) => skill.platform)).toEqual([
		"qoder",
	]);
	expect(() => removeSelection({ ...input, platforms: ["qoder"] })).toThrow(
		"已保留",
	);
});

it("updates a Qoder-only Runtime without claiming a Codex installation or adding new skills", async () => {
	const input = { ...fixture(), runtime: true, platforms: ["qoder"] as const };
	installSelection(input);
	mkdirSync(join(input.projectDir, ".superharness"), { recursive: true });
	writeFileSync(
		join(input.projectDir, ".superharness/config.yaml"),
		"platforms:\n  - qoder\n",
	);
	await updateInstalledSkills(input, { packageRoot: input.packageRoot });
	expect(
		readManifest(input).skills.map(
			(skill) => `${skill.platform}/${skill.name}`,
		),
	).toEqual(["qoder/fixture-map"]);
});

it("retains shared assets during a force reset that deselects one host", () => {
	const input = { ...fixture(), runtime: true };
	installSelection(input);
	installSelection({ ...input, platforms: ["qoder"], replace: true });
	expect(readManifest(input).skills.map((skill) => skill.platform)).toEqual([
		"qoder",
	]);
	expect(
		existsSync(
			join(
				input.projectDir,
				".agents/skills/superharness-fixture-map/SKILL.md",
			),
		),
	).toBe(true);
});

it.each([
	["codex", "qoder"],
	["qoder", "codex"],
] as const)(
	"preserves standalone policy for mixed legacy layouts when %s installs first",
	(first, second) => {
		const input = { ...fixture(), runtime: true, platforms: [first, second] };
		const skills = (["codex", "qoder"] as const).map((platform) => {
			const path = join(
				input.projectDir,
				`.${platform}/skills/superharness-fixture-map`,
			);
			mkdirSync(path, { recursive: true });
			writeFileSync(join(path, "SKILL.md"), "Legacy instructions");
			return {
				name: "fixture-map",
				platform,
				version: "legacy",
				layout: platform === "codex" ? "native" : "runtime",
				digest: treeDigest(path),
				requiredBy: ["fixture-map"],
			};
		});
		writeJson(manifestPath(input), {
			schema_version: "toolkit-install/v1",
			skills,
		});
		installSelection(input);
		expect(
			readManifest(input).skills.every((skill) => skill.layout === "shared"),
		).toBe(true);
	},
);

it("keeps both host instructions with a shared entry independent of installation order", () => {
	const input = fixture();
	writeFileSync(
		join(input.packageRoot, "skills/productivity/fixture-map/SKILL.qoder.md"),
		"---\nname: fixture-map\ndescription: Qoder workspace.\n---\nUse the Qoder local subagent.\n",
	);
	installSelection(input);
	const directory = join(
		input.projectDir,
		".agents/skills/superharness-fixture-map",
	);
	const entry = readFileSync(join(directory, "SKILL.md"), "utf8");
	expect(entry).toContain("host-instructions/qoder.md");
	expect(entry).toContain("host-instructions/default.md");
	expect(
		readFileSync(join(directory, "host-instructions/qoder.md"), "utf8"),
	).toContain("Qoder local subagent");
	expect(
		readFileSync(join(directory, "host-instructions/default.md"), "utf8"),
	).toContain("Read the workspace map");
	expect(existsSync(join(directory, "SKILL.qoder.md"))).toBe(false);
	const before = treeDigest(directory);
	installSelection({ ...input, platforms: ["qoder", "codex"] });
	expect(treeDigest(directory)).toBe(before);
});

it.each(["project", "global"] as const)(
	"migrates both owned legacy directories and keeps shared digests current (%s)",
	(scope) => {
		const input = { ...fixture(), scope };
		const root = scope === "global" ? input.userDir : input.projectDir;
		const skills = input.platforms.map((platform) => {
			const path = join(root, `.${platform}/skills/superharness-fixture-map`);
			mkdirSync(path, { recursive: true });
			writeFileSync(join(path, "SKILL.md"), `Owned ${platform} skill`);
			return {
				name: "fixture-map",
				platform,
				version: "3.2.1",
				layout: "native" as const,
				digest: treeDigest(path),
				requiredBy: ["fixture-map"],
			};
		});
		writeJson(manifestPath(input), {
			schema_version: "toolkit-install/v1",
			skills,
		});
		const userFile = join(root, ".qoder/skills/my-skill.md");
		writeFileSync(userFile, "User-owned skill");
		installSelection({ ...input, updateOnly: true });
		for (const platform of input.platforms)
			expect(
				existsSync(join(root, `.${platform}/skills/superharness-fixture-map`)),
			).toBe(false);
		expect(readFileSync(userFile, "utf8")).toBe("User-owned skill");
		const source = join(
			input.packageRoot,
			"skills/productivity/fixture-map/SKILL.md",
		);
		writeFileSync(
			source,
			readFileSync(source, "utf8").replace(
				"Read the workspace map.",
				"Updated workspace instructions.",
			),
		);
		installSelection({ ...input, platforms: ["qoder"], updateOnly: true });
		const shared = join(root, ".agents/skills/superharness-fixture-map");
		expect(
			readManifest(input).skills.every(
				(skill) => skill.digest === treeDigest(shared),
			),
		).toBe(true);
		installSelection({ ...input, platforms: ["codex"], updateOnly: true });
		expect(readFileSync(join(shared, "SKILL.md"), "utf8")).toContain(
			"Updated workspace instructions.",
		);
	},
);

it.each([false, true])(
	"shares one host-neutral skill and retains it until the last host is removed (runtime=%s)",
	(runtime) => {
		const input = { ...fixture(), runtime };
		installSelection(input);
		const directory = join(input.projectDir, ".agents/skills");
		const path = join(directory, "superharness-fixture-map/SKILL.md");
		expect(readdirSync(directory)).toEqual(["superharness-fixture-map"]);
		const content = readFileSync(path, "utf8");
		expect(content).not.toMatch(/--platform (?:codex|qoder)\b/);
		expect(content).not.toContain("observe skill");
		for (const host of input.platforms)
			expect(existsSync(join(input.projectDir, `.${host}/skills`))).toBe(false);
		expect(
			readManifest(input)
				.skills.map((skill) => skill.platform)
				.sort(),
		).toEqual(["codex", "qoder"]);
		installSelection({ ...input, platforms: ["qoder", "codex"] });
		expect(readFileSync(path, "utf8")).toBe(content);
		removeSelection({ ...input, platforms: ["codex"] });
		expect(readFileSync(path, "utf8")).toBe(content);
		removeSelection({ ...input, platforms: ["qoder"] });
		expect(existsSync(path)).toBe(false);
	},
);
