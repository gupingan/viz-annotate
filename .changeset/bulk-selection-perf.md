---
"@viz-annotate/canvas-engine": minor
---

批量选中接口与大批量选中时的渲染退让。

- 新增 `SelectionManager.replaceSelection(ids)`：一次换入整个选中集只发一个 `batch` 事件，集合没变不发，换成空集发 `clear`。全选、框选归一、粘贴、解组与外部同步都应走它——逐条 `select` 发 n 个事件时，接收方每个事件都要重新解析当前选中集，总开销随数量立方增长。`SelectionChange['type']` 相应增加 `'batch'`。
- 新增 `SelectionManager.isBulk` 与导出常量 `BULK_SELECTION`（32）。选中数超过它时 `PointerMode.drawPreview` 只画选中框、不画逐形状缩放与顶点手柄，手柄的按下命中与 hover 探测同阈值跳过。
- 新增 `Stage.isDragging` 与 `ToolManager.isDragging`：指针拖拽或中键平移期间 `Stage.draw` 跳过 `renderHit`。移动读按下时的快照，框选是纯 AABB 相交，都不读命中像素；松手、换工具取消拖拽、平移结束各补一帧把它画回来。
- 选中角标的「画满不缩小」在大批量拖拽时退回按缩放隐藏，静止后恢复。`Shape` 侧靠 parent 链的结构识别舞台，新增的 `isDragging` / `isBulk` 都是可选成员，未挂载 Stage 的场景行为不变。
- 行为变更：多选集合中某一条被单击且没有拖动时，选中集在 mouseup 收回到点中的那个单位；拖动了则保留多选。
