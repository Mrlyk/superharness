import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { resolveAgentModel } from "../../../src/platforms/agent-models.js";
import {
	adaptAgentMarkdown,
	agentTargetsPlatform,
	agentToToml,
	parseAgentMd,
} from "../../../src/platforms/agent-toml.js";

const SAMPLE_MD = `---
name: check
description: "Review subagent for SDD workflow."
---

# Check Agent

You are a review agent.
`;

const SUMMARIZER_MD = `---
name: learn-summarizer
description: "Consume learning observations"
model: haiku
claude_model_env: SUPERHARNESS_LEARN_CLAUDE_MODEL
background: true
codex_model: gpt-5.6-terra
codex_model_env: SUPERHARNESS_LEARN_CODEX_MODEL
codex_reasoning_effort: low
qoder_model: inherit
qoder_model_env: SUPERHARNESS_LEARN_QODER_MODEL
---
Body text.`;

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("parseAgentMd", () => {
	it("extracts name, description and body", () => {
		const parsed = parseAgentMd(SAMPLE_MD);
		expect(parsed).toEqual({
			name: "check",
			description: "Review subagent for SDD workflow.",
			body: "# Check Agent\n\nYou are a review agent.",
		});
	});

	it("accepts unquoted description values", () => {
		const parsed = parseAgentMd(
			"---\nname: debug\ndescription: fix bugs\n---\nbody",
		);
		expect(parsed?.description).toBe("fix bugs");
	});

	it("returns null when name is missing", () => {
		expect(parseAgentMd("---\ndescription: x\n---\nbody")).toBeNull();
	});

	it("returns null when frontmatter is absent", () => {
		expect(parseAgentMd("# no frontmatter")).toBeNull();
	});
});

describe("agentToToml", () => {
	it("renders three fields with multiline instructions", () => {
		const toml = agentToToml({
			name: "check",
			description: "Review subagent.",
			body: "# Check Agent\n\nDo review.",
		});
		expect(toml).toBe(
			'name = "check"\ndescription = "Review subagent."\ndeveloper_instructions = """\n# Check Agent\n\nDo review.\n"""\n',
		);
	});

	it("escapes double quotes and backslashes in description", () => {
		const toml = agentToToml({
			name: "a",
			description: 'say "hi" via C:\\path',
			body: "b",
		});
		expect(toml).toContain('description = "say \\"hi\\" via C:\\\\path"');
	});

	it("escapes backslashes and quotes in body", () => {
		const toml = agentToToml({
			name: "a",
			description: "d",
			body: 'code \\n and """quoted"""',
		});
		expect(toml).toContain('code \\\\n and \\"\\"\\"quoted\\"\\"\\"');
	});

	it("escapes four consecutive quotes without breaking the delimiter", () => {
		const toml = agentToToml({
			name: "a",
			description: "d",
			body: 'x """" y',
		});
		expect(toml).toContain('x \\"\\"\\"\\" y');
	});

	it("does not emit model or sandbox_mode fields", () => {
		const toml = agentToToml({ name: "a", description: "d", body: "b" });
		expect(toml).not.toContain("model");
		expect(toml).not.toContain("sandbox_mode");
	});
});

describe("agentTargetsPlatform", () => {
	const QODER_ONLY_MD =
		"---\nname: adversarial-reviewer\ndescription: d\nplatforms: qoder\n---\nbody";

	it("limits an agent to its declared platform", () => {
		expect(agentTargetsPlatform(QODER_ONLY_MD, "qoder")).toBe(true);
		expect(agentTargetsPlatform(QODER_ONLY_MD, "claude")).toBe(false);
		expect(agentTargetsPlatform(QODER_ONLY_MD, "codex")).toBe(false);
		expect(agentTargetsPlatform(QODER_ONLY_MD, "cursor")).toBe(false);
	});

	it("accepts a comma-separated platform list", () => {
		const md = "---\nname: a\ndescription: d\nplatforms: qoder, codex\n---\nb";
		expect(agentTargetsPlatform(md, "qoder")).toBe(true);
		expect(agentTargetsPlatform(md, "codex")).toBe(true);
		expect(agentTargetsPlatform(md, "claude")).toBe(false);
	});

	it("targets every platform when the field is absent", () => {
		expect(agentTargetsPlatform(SAMPLE_MD, "claude")).toBe(true);
		expect(agentTargetsPlatform(SAMPLE_MD, "qoder")).toBe(true);
	});

	it("targets every platform when frontmatter is unparseable", () => {
		expect(agentTargetsPlatform("# no frontmatter", "codex")).toBe(true);
	});

	it("strips the platforms field from installed markdown", () => {
		const adapted = adaptAgentMarkdown(QODER_ONLY_MD, "qoder");
		expect(adapted).not.toMatch(/^platforms:/m);
	});
});

describe("cross-platform agent fields", () => {
	it("keeps model selection out of canonical agent sources", () => {
		for (const name of ["implement", "check", "learn-summarizer"]) {
			const agentPath = fileURLToPath(
				new URL(`../../../agents/${name}.md`, import.meta.url),
			);
			const source = readFileSync(agentPath, "utf-8");
			expect(source).not.toMatch(/^model:/m);
			expect(source).not.toMatch(/^(claude|codex|qoder)_model/m);
			expect(source).not.toMatch(/^codex_reasoning_effort:/m);
		}
	});

	it("preserves the canonical check contract in Codex TOML", () => {
		const agentPath = fileURLToPath(
			new URL("../../../agents/check.md", import.meta.url),
		);
		const parsed = parseAgentMd(readFileSync(agentPath, "utf-8"));
		if (!parsed) throw new Error("canonical check failed to parse");

		const toml = agentToToml(parsed);
		expect(toml).toContain("Spec compliance");
		expect(toml).toContain("Code quality");
		expect(toml).not.toContain("task-review-shard");
		expect(toml).not.toContain("review-package");
	});

	it("resolves the check agent to the review-tier model on every platform", () => {
		expect(resolveAgentModel("claude", "check")).toEqual({
			model: "opus",
			effort: "high",
		});
		expect(resolveAgentModel("codex", "check")).toEqual({
			model: "gpt-5.6-sol",
			effort: "high",
		});
		expect(resolveAgentModel("cursor", "check")).toEqual({
			model: "claude-opus-5[effort=high]",
		});
		expect(resolveAgentModel("qoder", "check")).toEqual({
			model: "[Ultimate](quest-ultimate)",
			effort: "high",
		});
		expect(resolveAgentModel("claude", "task-reviewer")).toBeUndefined();
	});

	it("emits Codex model fields from the installer configuration", () => {
		const parsed = parseAgentMd(SUMMARIZER_MD);
		if (!parsed) throw new Error("parse failed");
		const model = resolveAgentModel("codex", parsed.name);
		const toml = agentToToml(parsed, model);
		expect(toml).toContain('model = "gpt-5.6-terra"');
		expect(toml).toContain('model_reasoning_effort = "low"');
	});

	it("keeps TOML output byte-identical for agents without new fields", () => {
		const legacy = `---\nname: check\ndescription: "Review"\n---\nBody.`;
		const parsed = parseAgentMd(legacy);
		if (!parsed) throw new Error("parse failed");
		expect(agentToToml(parsed)).toBe(
			'name = "check"\ndescription = "Review"\ndeveloper_instructions = """\nBody.\n"""\n',
		);
	});

	it("injects Claude model defaults and removes legacy platform keys", () => {
		const cleaned = adaptAgentMarkdown(SUMMARIZER_MD, "claude");
		expect(cleaned).toContain("model: haiku");
		expect(cleaned).toContain("effort: low");
		expect(cleaned).toContain("background: true");
		expect(cleaned).not.toContain("codex_model");
		expect(cleaned).not.toContain("qoder_model");
		expect(cleaned).not.toContain("claude_model_env");
	});

	it("injects Qoder selector and effort from the installer configuration", () => {
		const adapted = adaptAgentMarkdown(SUMMARIZER_MD, "qoder");
		expect(adapted).toContain('model: "[Auto](quest-auto)"');
		expect(adapted).toContain("effort: low");
		expect(adapted).not.toContain("model: haiku");
		expect(adapted).not.toContain("background:");
		expect(adapted).not.toContain("codex_model");
		expect(adapted).not.toContain("qoder_model");
	});

	it("quotes Qoder model selectors as valid YAML strings", () => {
		vi.stubEnv("SUPERHARNESS_LEARN_QODER_MODEL", "[Auto](quest-auto)");

		const adapted = adaptAgentMarkdown(SUMMARIZER_MD, "qoder");
		const frontmatter = adapted.match(/^---\n([\s\S]*?)\n---/)?.[1];

		expect(adapted).toContain('model: "[Auto](quest-auto)"');
		expect(frontmatter).toBeDefined();
		expect(parseYaml(frontmatter ?? "")).toMatchObject({
			model: "[Auto](quest-auto)",
		});
	});

	it("injects Cursor general model names without an unsupported effort key", () => {
		const implement = SUMMARIZER_MD.replace(
			"name: learn-summarizer",
			"name: implement",
		);
		const adapted = adaptAgentMarkdown(implement, "cursor");
		expect(adapted).toContain("model: gpt-5.6-terra");
		expect(adapted).not.toMatch(/^effort:/m);
		expect(adapted).not.toContain("background:");
	});

	it("resolves the adversarial-reviewer model only for Qoder", () => {
		expect(resolveAgentModel("qoder", "adversarial-reviewer")).toEqual({
			model: "[Qwen3.8-Max-Preview](qmodel_preview)",
			effort: "high",
		});
		expect(resolveAgentModel("claude", "adversarial-reviewer")).toBeUndefined();
		expect(resolveAgentModel("codex", "adversarial-reviewer")).toBeUndefined();
		expect(resolveAgentModel("cursor", "adversarial-reviewer")).toBeUndefined();
	});

	it("overrides the adversarial-reviewer model via environment", () => {
		vi.stubEnv("SUPERHARNESS_ADVERSARIAL_QODER_MODEL", "[GLM-5.2](gm51model)");
		expect(resolveAgentModel("qoder", "adversarial-reviewer")?.model).toBe(
			"[GLM-5.2](gm51model)",
		);
	});

	it("supports per-platform model environment overrides", () => {
		vi.stubEnv("SUPERHARNESS_LEARN_CLAUDE_MODEL", "sonnet");
		vi.stubEnv("SUPERHARNESS_LEARN_CODEX_MODEL", "gpt-custom");
		vi.stubEnv("SUPERHARNESS_LEARN_QODER_MODEL", "[Auto](quest-auto)");
		expect(adaptAgentMarkdown(SUMMARIZER_MD, "claude")).toContain(
			"model: sonnet",
		);
		expect(resolveAgentModel("codex", "learn-summarizer")?.model).toBe(
			"gpt-custom",
		);
		expect(adaptAgentMarkdown(SUMMARIZER_MD, "qoder")).toContain(
			'model: "[Auto](quest-auto)"',
		);
	});
});
