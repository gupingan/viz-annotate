---
'@viz-annotate/canvas-engine': minor
---

新增 `vertexSelect` 交互场景事件

画布上选中的顶点（那个红色高亮点）此前只存在 `VertexEditor` 的 `selectedShape` / `selectedIndex`
两个字段里，选中、取消、删除顶点都不发任何事件，上层无法观察。

现在按 `hoverChange` 的同一形态补一条交互状态事件：

```ts
stage.on('sceneChange', e => {
  const data = e.data as SceneEvent;
  if (data.type === 'vertexSelect') {
    // data.detail = { shapeId: string | null, vertexIndex: number }
  }
});
```

- 纯新增：`InteractionEventType` 多一个成员，不改动任何既有事件的形状
- 选中/取消切换、ESC 清空、Delete 删顶点、切换工具时都会发出
- 与 `hoverChange` 一样带去重，状态没变不会重复触发
- `PointerMode.cancel()` 增加可选的 `ctx` 参数，传了才上报清空（不传行为不变）
