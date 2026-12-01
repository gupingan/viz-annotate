---
'@viz-annotate/canvas-engine': minor
'@viz-annotate/ui': patch
---

resize handle 尺寸只剩一个旋钮，Group 的锁定状态可序列化

canvas-engine：

- 删掉 `ToolManager.handleSize`。它与 `PointerMode.handleSize` 同名，注释写「世界坐标
  单位」，实际生效的那条按屏幕像素除以 viewport scale 折算；前者只被 `Stage` 写过，
  没有任何读取方。现在唯一入口是 `stage.resizeHandleSize(v)`，也可直接改
  `toolMgr.pointerMode.handleSize`，默认 6 屏幕像素。
- `Group.toJSON()` 补上 `listening` 与 `locked`，`registerDefaultTypes()` 的 Group
  工厂读回 `locked`。此前锁定的 pose 组存盘重载后变成未锁定，可以被取消组合。

ui：

- `ToggleGroup` 不再把 `spacing` 透传给 reka-ui 根节点，该属性原本会作为未知属性落在
  DOM 上。组内条目仍通过 provide 拿到间距。
