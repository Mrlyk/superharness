// Let Playwright install the dependencies supported by the current Linux distribution.
export async function prepareBrowserEnvironment(
	host = { platform: process.platform },
) {
	return { nativeDependencies: host.platform === "linux" };
}
