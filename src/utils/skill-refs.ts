// 把 claude 命名空间形式的 skill 交叉引用改写为前缀形式：
// "/superharness:learn" 与 "superharness:learn" 都变成 "superharness-learn"
// （斜杠一并去掉——非 claude 平台没有 /superharness:xxx 调用形式）
//
// 这条正则与安装期（src/platforms/skill-install.ts）改写 skill 包本身内容的
// 逻辑保持同一份实现：安装期改写的是 skill 包文件，这里改写的是 hook 在
// 运行时注入到会话上下文里的文本，两者都要在非 claude 平台把 skill 引用
// 转成前缀形式，否则会指向一个不存在的 skill 名。
export function rewriteSkillRefs(content: string): string {
	return content.replace(
		/\/?superharness:([a-z][a-z0-9-]*)/g,
		"superharness-$1",
	);
}
