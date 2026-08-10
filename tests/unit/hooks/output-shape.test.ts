import { describe, expect, it } from "vitest";
import { buildOutput as buildQoderUserPromptSubmitOutput } from "../../../src/hooks/qoder-user-prompt-submit.js";
import {
	buildCursorOutput,
	buildOutput as buildSessionStartOutput,
} from "../../../src/hooks/session-start.js";
import { buildOutput as buildUserPromptSubmitOutput } from "../../../src/hooks/user-prompt-submit.js";

// 父线程 hook 的 stdout 输出格式是平台适配的契约面；这里对各自的纯输出构建函数
// 做最小 shape 断言，防止跨平台字段回归（例如 hookEventName 写死、decision 漂移）。

describe("session-start buildOutput", () => {
	it("hookEventName 固定为 SessionStart，携带传入的 context", () => {
		const output = buildSessionStartOutput("some context");
		expect(output.hookSpecificOutput.hookEventName).toBe("SessionStart");
		expect(output.hookSpecificOutput.additionalContext).toBe("some context");
	});
});

describe("session-start buildCursorOutput", () => {
	it("输出 Cursor 原生 sessionStart 协议，无 hookSpecificOutput 包装", () => {
		expect(buildCursorOutput("ctx")).toEqual({ additional_context: "ctx" });
	});
});

describe("user-prompt-submit buildOutput", () => {
	it("hookEventName 固定为 UserPromptSubmit，携带传入的面包屑", () => {
		const output = buildUserPromptSubmitOutput("breadcrumb text");
		expect(output.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
		expect(output.hookSpecificOutput.additionalContext).toBe("breadcrumb text");
	});
});

describe("qoder-user-prompt-submit buildOutput", () => {
	it("hookEventName 固定为 UserPromptSubmit，携带传入的上下文", () => {
		const output = buildQoderUserPromptSubmitOutput("qoder context");
		expect(output.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
		expect(output.hookSpecificOutput.additionalContext).toBe("qoder context");
	});
});
