# Motion — 静态 SVG 按需转换动图

公开能力：

```text
已验证的静态 SVG → 动画 SVG（默认）+ motion report
                  → GIF（可选）+ motion report
```

默认生成流程只交付静态 SVG 和可选 PNG。仅在用户明确要求 `让这张图动起来`、`生成动态 SVG`、`生成 GIF`、`Animate this diagram` 或同义表达时执行本流程。动图请求未指定格式时选择动画 SVG；明确要求 GIF 时选择 GIF。

## Contents

- 输出契约
- 源 SVG 契约
- 转换命令
- 共享动效语法
- 格式实现
- 运行依赖
- 完成条件

## 输出契约

| 参数 | 动画 SVG（默认） | GIF（可选） |
|---|---:|---:|
| 宽度 | 960px | 960px |
| 时长 | 5.75s | 5.75s |
| 帧率参数 | 20fps 关键帧采样基准 | 20fps 实际帧率 |
| 关键帧/帧数 | 115 | 115 |
| 循环 | 无限 | 无限 |
| 报告 | `<output>.motion.json` | `<output>.motion.json` |

源 SVG 始终保留为静态真源。转换器只修改内存副本并原子写入新文件。动画 SVG 使用 CSS keyframes；GIF 使用临时栅格帧。两种模式都不把动画或字体修改写回源文件。

## 源 SVG 契约

转换前必须满足：

1. `validate-svg.mjs` 已通过。
2. 根元素包含正数 `viewBox`、`width` 和 `height`。
3. 每条业务连接或时序消息带 `data-connection="true"`。
4. 每条业务连接带唯一、从 `0` 递增的 `data-motion-order`。
5. 每个连接标签带与所属连接相同序号的 `data-motion-for`；无标签连接可省略。
6. 图例箭头带 `data-motion="exclude"`。
7. 连接保留冻结 marker 和原始语义色；节点、文本、容器和相机保持静止。
8. GIF 模式遇到中文时，转换环境中必须存在覆盖全部实际中文字符的字体。

转换器优先选择 `data-connection="true"` 的元素。旧 SVG 没有该属性时，回退选择带 `marker-end` 的非图例几何元素；新图不得依赖回退逻辑。

## 转换命令

默认输出 `<source>-animated.svg`：

```bash
SKILL_ROOT="${CLAUDE_SKILL_DIR:-/absolute/path/from-loaded-skill}"
node "$SKILL_ROOT/scripts/svg2motion.mjs" diagram.svg
```

指定输出路径或运动参数：

```bash
node "$SKILL_ROOT/scripts/svg2motion.mjs" diagram.svg diagram-motion.svg \
  --duration 5.75 --fps 20 --width 960 --report diagram-motion.motion.json
```

明确选择 GIF：

```bash
node "$SKILL_ROOT/scripts/svg2motion.mjs" diagram.svg --format gif
node "$SKILL_ROOT/scripts/svg2motion.mjs" diagram.svg diagram.gif --format gif
```

`svg2gif.mjs` 继续作为显式 GIF 的兼容入口。

## 共享动效语法

两种格式调用同一组运动计算函数：

1. 初始状态保留节点、标题和容器，业务连接及其标签暂不显示。
2. 连接按 `data-motion-order` 依次出现，标签随所属连接同步出现。
3. 所有已出现的连接叠加短线段流动效果，运动方向与 marker 指向一致。
4. 节点、标题、标签位置、容器、背景和 viewBox 始终固定。
5. 最后五个时间采样点渐隐，然后回到初始状态并无限循环。

转换器不推断业务阶段，也不移动节点。需要特殊动效时先扩展 DiagramSpec 和确定性脚本。

## 格式实现

动画 SVG：

- 生成独立 SVG 文件，在内存副本中加入 CSS `@keyframes` 和流动覆盖线。
- 不写 JavaScript、`<script>`、SMIL `<animate>` 或 `<animateTransform>`。
- `fps` 作为关键帧采样基准；实际绘制频率由 SVG 查看器决定。
- 保留源 SVG 字体链，最终字体由查看器运行环境解析，因此 motion report 记录 `font_resolution: viewer font stack`。

GIF：

- 按相同关键帧状态生成 SVG 内存帧。
- resvg 逐帧渲染 RGBA，gifenc 量化并编码 GIF。
- `fps` 是 GIF 实际帧率；motion report 记录实际中文字体选择。

## 运行依赖

所有转换使用 Node.js 20+ 和 npm。首次执行按锁文件安装 xmldom、resvg、gifenc、fontkit 到技能目录外的缓存；可用 `node "$SKILL_ROOT/scripts/setup.mjs"` 提前安装。

中文 PNG/GIF 通过 Fontconfig 或 macOS、Linux、Windows 常见字体路径发现字体，fontkit 检查单个字体面的完整字符覆盖，resvg 检查两组中文字形像素不同。支持 `DRAW_TECH_SVG_CJK_FONT` 与 `DRAW_TECH_SVG_CJK_FONT_FILE` 显式指定字体。仅在内存副本注入字体，保留纯拉丁等宽文本；缺字体或方框回退分别返回 CJK_FONT_UNAVAILABLE、CJK_FONT_UNRENDERABLE。

运行只读体检：

```bash
node "$SKILL_ROOT/scripts/check-deps.mjs"
```

## 完成条件

- 源 SVG 的 SHA-256 在转换前后相同。
- 输出格式、尺寸、时长、循环和连接数量与请求一致。
- 动画 SVG 可解析，包含 CSS keyframes 和运动覆盖线，不包含脚本或 SMIL。
- GIF 可读取且包含多帧，循环次数为无限。
- 两种格式的连接显隐与流动方向使用同一运动模型。
- motion report 记录源文件哈希、画布、连接数量、参数和输出路径；GIF 另外记录实际中文字体族、字体文件和解析方式。
- 交付时同时报告静态 SVG、动图文件和 motion report 路径。
