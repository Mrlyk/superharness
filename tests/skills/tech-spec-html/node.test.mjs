import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
test("HTML checker reads real headings, entities and detects broken content", async () => {
	const { inspect } = await import(
		"../../../skills/requirements/tech-spec-html/scripts/check_html.mjs"
	);
	const dir = mkdtempSync(join(tmpdir(), "html-node-"));
	const path = join(dir, "page.html");
	const chapters = [
		"一、背景",
		"二、目标",
		"三、技术方案",
		"四、技术风险分析",
		"五、影响范围",
	];
	const content = `<!doctype html><html><body>${chapters.map((v, i) => `<h2 id="s${i}">${v}</h2>`).join("")}<a href="#s0">目录</a><code class="language-json">{&quot;x&quot;: 1}</code><script>const a = '<h2>假标题</h2>';</script></body></html>`;
	try {
		writeFileSync(path, content);
		assert.equal((await inspect(path)).passed, true);
		writeFileSync(
			path,
			`${content.replace('href="#s0"', 'href="#missing"')}<img src="remote.png"><div id="s0">{{TITLE}}</div>`,
		);
		const result = await inspect(path);
		assert.equal(result.passed, false);
		assert.equal(result.issues.length, 4);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
