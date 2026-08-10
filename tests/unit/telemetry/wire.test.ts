import { describe, expect, it } from "vitest";
import { eventUuid } from "../../../src/telemetry/wire.js";

describe("eventUuid", () => {
	it("is deterministic for the same input", () => {
		const input = {
			project: "superharness",
			tracePath: "tasks/07-30-telemetry/trace.jsonl",
			line: '{"event":"task:transition","ts":"2026-07-30T10:00:00Z"}',
		};
		expect(eventUuid(input)).toBe(eventUuid({ ...input }));
	});

	it("differs when the line differs", () => {
		const base = {
			project: "superharness",
			tracePath: "trace.jsonl",
			line: "line-a",
		};
		expect(eventUuid(base)).not.toBe(eventUuid({ ...base, line: "line-b" }));
	});

	it("formats as a v5-style uuid with version and variant bits set", () => {
		const id = eventUuid({
			project: "p",
			tracePath: "t",
			line: "l",
		});
		expect(id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});
});
