import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { repoNameFromUrl } from "./repo-clone.js";

export interface DiscoverDeps {
	execGit?: (args: string[], cwd: string) => string;
	mdfind?: (name: string) => string[];
	listDir?: (dir: string) => string[];
}

export interface DiscoverLocalRepoInput {
	url: string;
	primaryParent: string;
	deps?: DiscoverDeps;
}

/** 将 git 仓库地址归一为 `host/group/name` 小写形态，去掉协议差异与 .git 后缀。 */
export function normalizeRepoUrl(url: string): string {
	const trimmed = url.trim().replace(/\.git$/, "");
	const sshMatch = trimmed.match(/^git@([^:]+):(.+)$/);
	if (sshMatch) {
		const [, host, path] = sshMatch;
		return `${host}/${path}`.toLowerCase();
	}
	const httpsMatch = trimmed.match(/^https?:\/\/([^/]+)\/(.+)$/);
	if (httpsMatch) {
		const [, host, path] = httpsMatch;
		return `${host}/${path}`.toLowerCase();
	}
	return trimmed.toLowerCase();
}

function defaultExecGit(args: string[], cwd: string): string {
	return String(
		execFileSync("git", args, {
			cwd,
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "ignore"],
		}),
	).trim();
}

function defaultMdfind(name: string): string[] {
	return String(
		execFileSync("mdfind", [`kMDItemFSName == '${name}'`], {
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "ignore"],
		}),
	)
		.split("\n")
		.filter(Boolean);
}

function defaultListDir(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => join(dir, entry.name));
}

function candidatePaths(
	input: DiscoverLocalRepoInput,
	repoName: string,
): string[] {
	const mdfind = input.deps?.mdfind ?? defaultMdfind;
	const listDir = input.deps?.listDir ?? defaultListDir;

	let mdfindResults: string[] = [];
	try {
		mdfindResults = mdfind(repoName);
	} catch {
		mdfindResults = [];
	}

	let dirResults: string[] = [];
	try {
		dirResults = listDir(input.primaryParent);
	} catch {
		dirResults = [];
	}

	const absoluteParent = resolve(input.primaryParent);
	const candidates = new Set<string>();
	for (const path of mdfindResults) candidates.add(resolve(path));
	for (const path of dirResults) candidates.add(resolve(path));
	candidates.delete(absoluteParent);
	return [...candidates];
}

/** 在本机磁盘按 mdfind 与主仓父目录扫描，找出 remote origin 与目标 url 归一相等的候选仓库路径。 */
export function discoverLocalRepo(input: DiscoverLocalRepoInput): string[] {
	const repoName = repoNameFromUrl(input.url);
	const targetNormalized = normalizeRepoUrl(input.url);
	const execGit = input.deps?.execGit ?? defaultExecGit;

	const candidates = candidatePaths(input, repoName);
	const hits: string[] = [];
	for (const candidate of candidates) {
		let remote: string;
		try {
			remote = execGit(["remote", "get-url", "origin"], candidate);
		} catch {
			continue;
		}
		if (normalizeRepoUrl(remote) === targetNormalized) hits.push(candidate);
	}
	return hits;
}
