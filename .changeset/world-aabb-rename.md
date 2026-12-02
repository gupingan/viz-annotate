---
'@viz-annotate/canvas-engine': minor
---

边界取值改名：`Node.getWorldAABB()`，`Stage.getCanvasRect()`

`getClientRect()` 这个名字承了两种意思：节点的世界包围盒，以及 Stage 的画布矩形。
而节点的包围盒此前按 Konva 的叫法写成「客户端矩形」，实际返回的是世界坐标，
还因为各形状实现不同而不统一。

- 节点侧改叫 `getWorldAABB()`，返回世界坐标包围盒。`Line` 与 `Polygon` 逐点过
  `getAbsoluteTransform`，旋转后的外廓算进去了；其余形状只取绝对位置加本地尺寸，
  rotation 不参与，`Point` 不乘 scale，`BackgroundImage` 不含自身偏移。这层差异
  写进了方法注释，不做行为改动。
- `Stage` 侧改叫 `getCanvasRect()`，仍是 `{ x: 0, y: 0, width, height }`。
- 两处都不保留旧名别名。
