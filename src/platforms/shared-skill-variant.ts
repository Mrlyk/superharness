import {
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** Keep complete host instructions behind one discoverable SKILL.md. */
export function applySharedSkillVariant(directory: string): void {
	const variants = readdirSync(directory).filter((name) =>
		/^SKILL\.[^.]+\.md$/.test(name),
	);
	const shared = variants.filter((name) =>
		/^SKILL\.(codex|qoder)\.md$/.test(name),
	);
	if (shared.length) {
		const path = join(directory, "SKILL.md");
		const canonical = readFileSync(path, "utf8");
		const frontmatter = canonical.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
		if (!frontmatter) throw new Error(`缺少技能元数据: ${path}`);
		const hostDirectory = join(directory, "host-instructions");
		mkdirSync(hostDirectory, { recursive: true });
		const hosts = new Map(shared.map((name) => [name.slice(6, -3), name]));
		for (const [host, source] of [...hosts, ["default", "SKILL.md"]]) {
			const original = readFileSync(join(directory, source), "utf8");
			if (!/^---\r?\n[\s\S]*?\r?\n---\r?\n?/.test(original))
				throw new Error(`缺少技能元数据: ${join(directory, source)}`);
			const content = original
				.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
				.replace(/\]\((?![a-z]+:|\/|#)([^)]+)\)/gi, "](../$1)");
			writeFileSync(join(hostDirectory, `${host}.md`), content);
		}
		const routes = ["codex", "qoder"].map(
			(host) =>
				`- ${host}: read [instructions](host-instructions/${hosts.has(host) ? host : "default"}.md).`,
		);
		writeFileSync(
			path,
			`${frontmatter[0]}\n# Host instructions\n\nUse the current session's host identity to load exactly one instruction file before proceeding. Keep script and resource paths relative to this skill directory unless the linked document explicitly says otherwise.\n\n${routes.join("\n")}\n`,
		);
	}
	for (const name of variants) rmSync(join(directory, name));
}
