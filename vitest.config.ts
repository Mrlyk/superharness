import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globals: true,
		setupFiles: ["tests/setup.ts"],
		include: [
			"tests/unit/**/*.test.ts",
			"tests/e2e/**/*.test.ts",
			"tests/installer/**/*.test.ts",
		],
		// 全量并发下 spawn/HTTP 密集用例会超默认 5s，统一抬高避免逐文件补丁（F6）
		testTimeout: 20000,
		hookTimeout: 30000,
	},
});
