import { describe, expect, it } from "vitest";
import {
	completionVersion,
	nextCompletionTimestamp,
} from "../../../src/telemetry/completion-version.js";

describe("completion version", () => {
	it("uses the completed timestamp only for a valid complete task", () => {
		expect(
			completionVersion({
				phase: "complete",
				completed_at: "2026-08-04T09:10:11.000Z",
			}),
		).toBe("completed:2026-08-04T09:10:11.000Z");
		expect(
			completionVersion({
				phase: "check",
				completed_at: "2026-08-04T09:10:11Z",
			}),
		).toBeNull();
		expect(
			completionVersion({ phase: "complete", completed_at: "invalid" }),
		).toBeNull();
	});

	it("moves one millisecond forward when the clock does not advance", () => {
		expect(
			nextCompletionTimestamp({
				now: "2026-08-04T10:00:00.000Z",
				previous: "2026-08-04T10:00:00.000Z",
			}),
		).toBe("2026-08-04T10:00:00.001Z");
		expect(
			nextCompletionTimestamp({
				now: "2026-08-04T09:59:59.000Z",
				previous: "2026-08-04T10:00:00.000Z",
			}),
		).toBe("2026-08-04T10:00:00.001Z");
		expect(
			nextCompletionTimestamp({
				now: "2026-08-04T10:00:00.002Z",
				previous: "2026-08-04T10:00:00.000Z",
			}),
		).toBe("2026-08-04T10:00:00.002Z");
	});
});
