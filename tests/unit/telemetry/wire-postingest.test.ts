import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TelemetryConfig } from "../../../src/telemetry/config.js";
import type { IngestEnvelope } from "../../../src/telemetry/wire.js";
import { postIngest } from "../../../src/telemetry/wire.js";

function makeEnvelope(eventCount: number): IngestEnvelope {
	return {
		reporter: {
			user_id: "u@example.com",
			project: "superharness",
			platform: "claude-code",
		},
		events: Array.from({ length: eventCount }, (_, i) => ({
			event_uuid: `uuid-${i}`,
			ts: "2026-07-30T10:00:00Z",
			event: "task:transition",
		})),
		sessions: [],
		requirements: [],
	};
}

describe("postIngest", () => {
	let requests: {
		url: string | undefined;
		headers: Record<string, string | string[] | undefined>;
		body: unknown;
	}[];
	let failOnBatchIndex: number | null;
	let server: ReturnType<typeof createServer>;
	let cfg: TelemetryConfig;

	beforeEach(async () => {
		requests = [];
		failOnBatchIndex = null;
		let batchIndex = 0;
		server = createServer((req, res) => {
			let raw = "";
			req.on("data", (chunk) => {
				raw += chunk;
			});
			req.on("end", () => {
				const currentIndex = batchIndex;
				batchIndex += 1;
				requests.push({
					url: req.url,
					headers: req.headers,
					body: JSON.parse(raw || "{}"),
				});
				if (failOnBatchIndex !== null && currentIndex === failOnBatchIndex) {
					res.writeHead(500);
					res.end("boom");
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						accepted: { events: 1, sessions: 0, requirements: 0 },
					}),
				);
			});
		});
		await new Promise<void>((resolve) => server.listen(0, resolve));
		const port = (server.address() as AddressInfo).port;
		// endpoint 语义为 API base；/ingest 由 postIngest 追加。
		cfg = {
			enabled: true,
			endpoint: `http://127.0.0.1:${port}/api/v1/telemetry`,
			apiKey: "team-key",
			projectName: "superharness",
			platforms: [],
		};
	});

	afterEach(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it("sends events in batches of 500 with the X-SH-Key header on success", async () => {
		const ok = await postIngest(cfg, makeEnvelope(1200));
		expect(ok).toBe(true);
		expect(requests).toHaveLength(3);
		expect((requests[0]?.body as IngestEnvelope).events).toHaveLength(500);
		expect((requests[2]?.body as IngestEnvelope).events).toHaveLength(200);
		for (const req of requests) {
			expect(req.headers["x-sh-key"]).toBe("team-key");
			expect(req.url?.endsWith("/ingest")).toBe(true);
			expect(req.url).toBe("/api/v1/telemetry/ingest");
		}
	});

	it("returns false and stops after the failing batch", async () => {
		failOnBatchIndex = 1;
		const ok = await postIngest(cfg, makeEnvelope(1200));
		expect(ok).toBe(false);
		expect(requests).toHaveLength(2);
	});
});
