---
'@viz-annotate/canvas-engine': minor
---

OBB 参数化的公式只剩一份：四个角点与「中心 + 宽 + 高 + 角度」的互换收敛到引擎的 `Geometry.ts`，`@viz-annotate/utils` 的 `obb-geometry` 改为只做字段名适配（`w`/`h` 对 `width`/`height`），不再各自维护一份公式。

`obbFromPoints` 与 `obbCenter` 的入参从 `Vector2[]` 放宽为 `Vector2d[]`（`Vector2` 天然满足，调用方无感），返回类型不变，属兼容性扩展。
