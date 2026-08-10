import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";

export interface RevisionRepository {
	path: string;
	head: string;
}

export interface RevisionSet {
	primary_repo: string;
	repositories: Record<string, RevisionRepository>;
}

export interface RevisionSetValidationInput {
	revisionSet: RevisionSet;
	currentHeads: Record<string, string>;
}

export interface RevisionSetValidationResult {
	valid: boolean;
	driftedRepositories: string[];
}

const verifiedHeadPattern =
	/^- Verified Implementation HEAD:\s*([0-9a-f]{40})\s*$/im;
const revisionSectionPattern =
	/^## Verified Repository Heads[^\S\r\n]*\r?\n(?:[^\S\r\n]*\r?\n)*```yaml[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```[^\S\r\n]*$/m;
const revisionHeadingPattern = /^## Verified Repository Heads[^\S\r\n]*$/m;

function sortedRepositories(repositories: Record<string, RevisionRepository>) {
	return Object.fromEntries(
		Object.entries(repositories).sort(([left], [right]) =>
			left.localeCompare(right),
		),
	) as Record<string, RevisionRepository>;
}

function normalizeRevisionSet(value: unknown): RevisionSet {
	if (!value || typeof value !== "object")
		throw new Error("verification.md 缺少有效的 repository heads");
	const candidate = value as {
		primary_repo?: unknown;
		repositories?: unknown;
	};
	if (
		typeof candidate.primary_repo !== "string" ||
		!candidate.repositories ||
		typeof candidate.repositories !== "object"
	)
		throw new Error("verification.md 缺少有效的 repository heads");
	const repositories = Object.fromEntries(
		Object.entries(candidate.repositories as Record<string, unknown>).map(
			([id, repository]) => {
				const entry = repository as { path?: unknown; head?: unknown };
				if (
					typeof entry.path !== "string" ||
					typeof entry.head !== "string" ||
					!/^[0-9a-f]{40}$/.test(entry.head)
				)
					throw new Error("verification.md 包含无效的 repository head");
				return [id, { path: entry.path, head: entry.head }];
			},
		),
	) as Record<string, RevisionRepository>;
	if (!repositories[candidate.primary_repo])
		throw new Error("verification.md 的 primary repository 不存在");
	return {
		primary_repo: candidate.primary_repo,
		repositories: sortedRepositories(repositories),
	};
}

export function readVerifiedRevisionSet(taskDir: string): RevisionSet {
	const verification = join(taskDir, "verification.md");
	if (!existsSync(verification))
		throw new Error("verification.md 缺少有效的 Verified Implementation HEAD");
	const content = readFileSync(verification, "utf-8");
	const section = content.match(revisionSectionPattern)?.[1];
	if (section) {
		const revisionSet = normalizeRevisionSet(parse(section));
		const verifiedHead = content.match(verifiedHeadPattern)?.[1];
		if (
			verifiedHead &&
			verifiedHead !== revisionSet.repositories[revisionSet.primary_repo].head
		)
			throw new Error(
				"verification.md 的 primary HEAD 与 repository heads 不一致",
			);
		return revisionSet;
	}
	if (revisionHeadingPattern.test(content)) {
		throw new Error("verification.md 缺少有效的 repository heads");
	}
	const match = content.match(verifiedHeadPattern);
	if (!match)
		throw new Error("verification.md 缺少有效的 Verified Implementation HEAD");
	return {
		primary_repo: "primary",
		repositories: { primary: { path: ".", head: match[1] } },
	};
}

export function renderVerifiedRevisionSet(
	content: string,
	revisionSet: RevisionSet,
): string {
	const normalized = normalizeRevisionSet(revisionSet);
	const primaryHead = normalized.repositories[normalized.primary_repo].head;
	const heads = stringify({
		primary_repo: normalized.primary_repo,
		repositories: normalized.repositories,
	}).trimEnd();
	const headLine = `- Verified Implementation HEAD: ${primaryHead}`;
	const withPrimary = content.match(verifiedHeadPattern)
		? content.replace(verifiedHeadPattern, headLine)
		: `${content.trimEnd()}\n\n${headLine}\n`;
	const section = `## Verified Repository Heads\n\n\`\`\`yaml\n${heads}\n\`\`\``;
	const start = withPrimary.indexOf("## Verified Repository Heads\n");
	if (start < 0) return `${withPrimary.trimEnd()}\n\n${section}\n`;
	const next = withPrimary.indexOf("\n## ", start + 1);
	const before = withPrimary.slice(0, start).trimEnd();
	const after = next < 0 ? "" : withPrimary.slice(next + 1).trimStart();
	return `${before}\n\n${section}${after ? `\n\n${after}` : "\n"}`;
}

export function validateRevisionSet(
	input: RevisionSetValidationInput,
): RevisionSetValidationResult {
	const driftedRepositories = Object.entries(input.revisionSet.repositories)
		.filter(([id, repository]) => input.currentHeads[id] !== repository.head)
		.map(([id]) => id)
		.sort((left, right) => left.localeCompare(right));
	return { valid: driftedRepositories.length === 0, driftedRepositories };
}
