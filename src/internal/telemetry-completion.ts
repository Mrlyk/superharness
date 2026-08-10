import { drainCompletionOutbox } from "../telemetry/completion-sync.js";

const [projectDir, platform] = process.argv.slice(2);
if (!projectDir) process.exitCode = 1;
else {
	let diagnostics: string[] = [];
	for (let attempt = 0; attempt < 3; attempt++) {
		const result = await drainCompletionOutbox({ projectDir, platform });
		diagnostics = result.diagnostics;
		if (result.retained === 0) break;
	}
	if (diagnostics.length > 0)
		process.stderr.write(`${diagnostics.join("; ")}\n`);
}
