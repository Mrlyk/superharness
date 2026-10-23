import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	cpSync,
	existsSync,
	fsyncSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { RUNTIME_PLATFORMS } from "./catalog.js";
import { mcpConfigPaths } from "./mcp-paths.js";
import {
	type InstallContext,
	installRoot,
	manifestPath,
	skillDirectory,
	treeDigest,
} from "./state.js";

export interface FileChange {
	target: string;
	source?: string;
	content?: string;
	mode?: number;
	expectedContent?: string | null;
	expectedDigest?: string | null;
}
interface JournalEntry {
	target: string;
	pending: string;
	backup: string;
	original: string | null;
	next: string | null;
}
interface Journal {
	schema: "install-transaction/v1";
	id: string;
	context: InstallContext;
	phase: "preparing" | "applying" | "committed";
	entries: JournalEntry[];
}

export function assertSafeTarget(root: string, target: string): void {
	const parts = relative(root, target).split(sep);
	if (parts[0] === "..") throw new Error(`目录超出安装范围: ${target}`);
	let current = root;
	for (const part of parts) {
		current = join(current, part);
		try {
			if (lstatSync(current).isSymbolicLink())
				throw new Error(`目标包含符号链接，已保留: ${current}`);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	}
}
function digest(path: string): string | null {
	if (!existsSync(path)) return null;
	const stat = lstatSync(path);
	if (stat.isSymbolicLink())
		throw new Error(`事务目标包含符号链接，已保留: ${path}`);
	return stat.isDirectory()
		? `d:${treeDigest(path)}`
		: `f:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
}
function journalPath(context: InstallContext): string {
	return join(context.stateDir, "install-transaction.json");
}
function persist(journal: Journal): void {
	const path = journalPath(journal.context);
	mkdirSync(dirname(path), { recursive: true });
	const fd = openSync(`${path}.tmp`, "w", 0o600);
	try {
		writeFileSync(fd, JSON.stringify(journal));
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
	renameSync(`${path}.tmp`, path);
	const directory = openSync(dirname(path), "r");
	try {
		fsyncSync(directory);
	} finally {
		closeSync(directory);
	}
}
function managedTarget(context: InstallContext, target: string): boolean {
	if (
		context.scope === "project" &&
		/^\.(codex|claude|qoder|cursor)\/hooks\/(session-start|user-prompt-submit|qoder-user-prompt-submit|telemetry-stop|skill-invocation)\.js(\.map)?$/.test(
			relative(installRoot(context), target),
		)
	)
		return true;
	if (
		/^\.(codex|claude|qoder|cursor)\/agents\/(check|research|learn-summarizer|adversarial-reviewer)\.(md|toml)$/.test(
			relative(installRoot(context), target),
		)
	)
		return true;
	if (
		context.scope === "project" &&
		/^[a-z0-9][a-z0-9-]*$/.test(
			relative(
				join(context.projectDir, ".claude/commands/superharness"),
				target,
			),
		)
	)
		return true;
	if (!isAbsolute(target)) return false;
	if (
		context.scope === "project" &&
		target === join(context.projectDir, ".superharness", ".gitignore")
	)
		return true;
	if (
		context.scope === "project" &&
		/^superharness-[a-z0-9][a-z0-9-]*\.md$/.test(
			relative(join(context.projectDir, ".cursor/commands"), target),
		)
	)
		return true;
	if (
		/^superharness-[a-z0-9][a-z0-9-]*$/.test(
			relative(join(installRoot(context), ".agents", "skills"), target),
		)
	)
		return true;
	if (
		target === manifestPath(context) ||
		target === join(context.stateDir, "bin", "superharness") ||
		target === join(context.stateDir, "bin", "playwright-cli")
	)
		return true;
	for (const platform of RUNTIME_PLATFORMS) {
		if (mcpConfigPaths(context, platform).includes(target)) return true;
		const name = relative(skillDirectory(context, platform), target);
		if (/^superharness-[a-z0-9][a-z0-9-]*$/.test(name)) return true;
		const host = platform === "claude-code" ? ".claude" : `.${platform}`;
		const config =
			platform === "codex" || platform === "cursor"
				? "hooks.json"
				: "settings.json";
		if (target === join(installRoot(context), host, config)) return true;
	}
	return false;
}
function validate(journal: Journal, context: InstallContext): void {
	if (
		journal.schema !== "install-transaction/v1" ||
		!/^[a-f0-9-]{36}$/.test(journal.id) ||
		journal.context?.stateDir !== context.stateDir ||
		journal.context?.userDir !== context.userDir ||
		!["preparing", "applying", "committed"].includes(journal.phase) ||
		!Array.isArray(journal.entries)
	)
		throw new Error("无法识别上次安装事务，已保留恢复记录。");
	for (const entry of journal.entries) {
		if (
			!managedTarget(journal.context, entry.target) ||
			entry.pending !== `${entry.target}.sh-new-${journal.id}` ||
			entry.backup !== `${entry.target}.sh-old-${journal.id}` ||
			[entry.original, entry.next].some(
				(value) => value !== null && !/^[df]:[a-f0-9]{64}$/.test(value),
			)
		)
			throw new Error("安装恢复路径或摘要无效，已保留原文件。");
		assertSafeTarget(
			entry.target.startsWith(`${context.stateDir}${sep}`)
				? context.stateDir
				: installRoot(journal.context),
			entry.target,
		);
	}
}
function rollbackEntry(entry: JournalEntry): void {
	const current = digest(entry.target);
	if (existsSync(entry.backup)) {
		if (digest(entry.backup) !== entry.original)
			throw new Error(`安装备份已被修改: ${entry.backup}`);
		if (
			current !== null &&
			current !== entry.next &&
			current !== entry.original
		)
			throw new Error(`目标存在用户修改，保留备份等待处理: ${entry.target}`);
		if (current !== null)
			rmSync(entry.target, { recursive: true, force: true });
		renameSync(entry.backup, entry.target);
	} else if (entry.original === null && current !== null) {
		if (current === entry.next)
			rmSync(entry.target, { recursive: true, force: true });
		else if (!existsSync(entry.pending))
			throw new Error(`目标存在用户修改，已保留: ${entry.target}`);
	} else if (
		entry.original !== null &&
		current !== entry.original &&
		!existsSync(entry.pending)
	) {
		throw new Error(`安装事务缺少可验证的旧文件: ${entry.target}`);
	}
	rmSync(entry.pending, { recursive: true, force: true });
}
export function recoverInstallTransaction(context: InstallContext): void {
	const path = journalPath(context);
	if (!existsSync(path)) return;
	const journal = JSON.parse(readFileSync(path, "utf-8")) as Journal;
	validate(journal, context);
	if (journal.phase === "preparing") {
		for (const entry of journal.entries)
			rmSync(entry.pending, { recursive: true, force: true });
	} else if (journal.phase === "applying") {
		const errors: string[] = [];
		for (const entry of [...journal.entries].reverse()) {
			try {
				rollbackEntry(entry);
			} catch (error) {
				errors.push(error instanceof Error ? error.message : String(error));
			}
		}
		if (errors.length) throw new Error(errors.join("\n"));
	} else {
		for (const entry of journal.entries) {
			rmSync(entry.pending, { recursive: true, force: true });
			rmSync(entry.backup, { recursive: true, force: true });
		}
	}
	rmSync(path);
}

/** 持久化意图后准备资产，再逐项切换；进程退出后由下一次安装恢复。 */
export function applyFileChanges(
	changes: FileChange[],
	context: InstallContext,
): void {
	for (const change of changes) {
		if (
			change.expectedDigest !== undefined &&
			digest(change.target) !== change.expectedDigest
		)
			throw new Error(`目录在安装过程中已被修改，已保留: ${change.target}`);
		if (change.expectedContent === undefined) continue;
		const actual = existsSync(change.target)
			? readFileSync(change.target, "utf8")
			: null;
		if (actual !== change.expectedContent)
			throw new Error(`配置在安装过程中已被修改，已保留: ${change.target}`);
	}
	const id = randomUUID();
	const journal: Journal = {
		schema: "install-transaction/v1",
		id,
		context,
		phase: "preparing",
		entries: changes.map((change) => ({
			target: change.target,
			pending: `${change.target}.sh-new-${id}`,
			backup: `${change.target}.sh-old-${id}`,
			original:
				change.expectedContent === undefined
					? change.expectedDigest !== undefined
						? change.expectedDigest
						: digest(change.target)
					: change.expectedContent === null
						? null
						: `f:${createHash("sha256").update(change.expectedContent).digest("hex")}`,
			next: change.source
				? digest(change.source)
				: change.content !== undefined
					? `f:${createHash("sha256").update(change.content).digest("hex")}`
					: null,
		})),
	};
	validate(journal, context);
	persist(journal);
	try {
		for (let index = 0; index < changes.length; index += 1) {
			const change = changes[index];
			const entry = journal.entries[index];
			mkdirSync(dirname(entry.target), { recursive: true });
			if (change.source)
				cpSync(change.source, entry.pending, { recursive: true });
			else if (change.content !== undefined)
				writeFileSync(entry.pending, change.content, {
					mode: change.mode ?? 0o600,
				});
			if (digest(entry.pending) !== entry.next)
				throw new Error(`安装暂存校验失败: ${entry.target}`);
		}
		journal.phase = "applying";
		persist(journal);
		for (const entry of journal.entries) {
			if (digest(entry.target) !== entry.original)
				throw new Error(`提交前目标已被修改，已保留: ${entry.target}`);
			if (entry.original !== null) renameSync(entry.target, entry.backup);
			if (entry.next !== null) renameSync(entry.pending, entry.target);
		}
		journal.phase = "committed";
		persist(journal);
	} finally {
		recoverInstallTransaction(context);
	}
}
