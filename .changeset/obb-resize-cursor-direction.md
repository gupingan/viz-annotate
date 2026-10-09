---
'@viz-annotate/canvas-engine': minor
---

OBB 四个 resize 角过去共用同一个方向的光标箭头，现在每个角按形状朝向显示对应方向，随旋转切换

`ResizeHandleInfo` 新增可选 `dir` 字段，用于声明 handle 的 resize 轴方向；`ResizeHandleManager.getHoveredHandle` 改为返回整个 `ResizeHandleInfo`（原先只返回 `HandlePosition`），以便调用方读到该方向。
