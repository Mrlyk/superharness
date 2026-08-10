import { describe, expect, it } from "vitest";
import {
	isTaskNotificationDetail,
	parseTaskNotification,
} from "../../../src/utils/task-notification.js";

describe("parseTaskNotification", () => {
	it("recognizes both full and historically truncated notifications", () => {
		expect(
			parseTaskNotification(
				"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>Claude API 529</summary></task-notification>",
			),
		).toEqual({
			taskId: "agent-7",
			status: "failed",
			detail: "agent-7 failed: Claude API 529",
			reason: "provider-529",
		});
		expect(
			parseTaskNotification(
				"<task-notification>\n<task-id>agent-7</task-id>\n<output-file>/tmp/result",
			),
		).toEqual({
			taskId: "agent-7",
			status: undefined,
			detail: "agent-7 notification",
			reason: undefined,
		});
		expect(isTaskNotificationDetail("ordinary user prompt")).toBe(false);
	});

	it("only extracts provider codes from HTTP, API, or status context", () => {
		expect(
			parseTaskNotification(
				"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>processed 429 rows</summary></task-notification>",
			)?.reason,
		).toBe("agent-failed");
		expect(
			parseTaskNotification(
				"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>HTTP status 503</summary></task-notification>",
			)?.reason,
		).toBe("provider-503");
		expect(
			parseTaskNotification(
				"<task-notification><task-id>agent-7</task-id><status>failed</status><summary>API Error: 529</summary></task-notification>",
			)?.reason,
		).toBe("provider-529");
	});
});
