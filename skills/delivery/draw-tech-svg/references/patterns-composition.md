# Composition Patterns

## Contents

- Split Comparison
- Venn / Overlap
- Callout Annotation
- Completion criteria

## Split Comparison

适用于前后、旧新、基线与改进方案之间的差异。

- 使用两个或三个等宽并列面板。
- 面板内部使用镜像结构和相同尺度。
- 标题直接陈述比较结论；面板标题只命名对象。
- 面板之间保留独立间隔，跨面板连接只用于表达真实转换。

完成标准：对应元素能在同一水平位置比较；面板视觉权重一致；差异无需依赖长段说明即可识别。

## Venn / Overlap

适用于共同归属、融合区域和共享责任。

- 使用两个或三个半透明圆或椭圆。
- 唯一区域和交集区域分别放置标签。
- 形状大小一致，交集面积足以容纳标签。
- 色值来自所选风格的语义 token，透明度保持一致。

完成标准：每个交集都有明确含义；标签位于对应区域；单图最多三个集合。

## Callout Annotation

适用于给主模式补充一到三项事实。

- callout 位于主流程之外，宽度随短文本自适应。
- 使用 pill_label、primary 或 Hand Sketch 便签视觉。
- 指向线使用 context 或无箭头的弱关联线。
- callout 连接进入目标附近的空白区域，不穿过主结构。

完成标准：移除 callout 后主图仍完整；每个 callout 只表达一个事实；callout 与主图没有遮挡。

## Completion criteria

- 对比、交集或注释关系支持 `main_claim`。
- 面板、集合和注释的视觉层级清楚。
- 与主模式组合时，次模式没有抢占主阅读路径。
