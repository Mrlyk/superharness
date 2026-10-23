/** Codex and Qoder discover the same installed skill files. */
export function isSharedSkillPlatform(platform?: string): boolean {
	return platform === "codex" || platform === "qoder";
}
