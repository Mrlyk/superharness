import { appendFileSync } from "node:fs";

export const PROJECT_UPDATE_API_VERSION = 1;

export async function runProjectUpdate(options) {
	appendFileSync(
		process.env.FAKE_NPM_TRACE,
		`${JSON.stringify({ event: "sentinel", pid: process.pid, options })}\n`,
	);
}
