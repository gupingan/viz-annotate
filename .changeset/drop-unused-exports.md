---
'@viz-annotate/canvas-engine': minor
---

剔除零引用的导出

全仓扫描（含测试与文档）后没有任何引用面的公开符号：

- canvas-engine：`IOBB` 类型。OBB 在场景图里就是四个点的 Polygon，序列化与命中都按
  点走，这个五元组结构没人构造也没人消费。
- types：`Transform`、`DrawState`、`DragState`、`HitResult`、`PanelZone`。视图变换在
  引擎侧是 `ViewportController` 的 `{ scale, offsetX, offsetY }`，拖拽与命中状态由组件
  局部 ref 持有，角落类型由 `PanelKey` 一侧表达，这几份声明是同一契约的过期副本。
- utils：整个 `queue.ts`（并发队列）。图片预加载走的是浏览器缓存与 `requestIdleCallback`
  那条路径，没有用到任务队列。
- composables/desktop：`MOTION_RISE` 预设。动效体系里浮层与列表条目当前共用
  `MOTION_LIST` 与 `MOTION_FADE`，这份没人用。

内部实现与调用点都没动，删除只涉及声明本身。
