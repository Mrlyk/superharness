export function repoNameFromUrl(url: string): string {
	const trimmed = url.trim().replace(/\.git$/, "");
	const segments = trimmed.split(/[/:]/).filter(Boolean);
	const name = segments[segments.length - 1];
	if (!name) throw new Error(`无法从仓库地址解析仓库名：${url}`);
	return name;
}
