# 事件系统

viz-annotate 提供两层事件：**DOM 事件**（形状级交互）和 **SceneEvent**（场景级数据变化）。

## DOM 事件

形状上的原生交互事件，支持冒泡。

```ts
rect.on('click', e => {
  console.log('clicked:', e.target.name());
});

rect.on('dblclick', e => {
  /* 双击 */
});
rect.on('mouseenter', e => {
  /* 进入 */
});
rect.on('mouseleave', e => {
  /* 离开 */
});
rect.on('mousedown', e => {
  /* 按下 */
});
rect.on('mouseup', e => {
  /* 释放 */
});
```

### 冒泡

事件沿场景图冒泡：Shape → Group → Layer → Stage。

```ts
stage.on('click', e => {
  // 任何形状被点击都会触发（最终冒泡到 Stage）
});

layer.on('click', e => {
  // 该 Layer 内的形状被点击时触发
});
```

### 取消冒泡

```ts
rect.on('click', e => {
  e.cancelBubble = true; // 阻止继续冒泡
});
```

## SceneEvent

场景级数据变化事件，统一通过 `stage.on('sceneChange')` 监听。

```ts
stage.on('sceneChange', e => {
  const event = e.data as SceneEvent;
  switch (event.type) {
    case 'shapeAdd':
      console.log('添加', event.detail.shapeIds);
      break;
    case 'shapeRemove':
      console.log('删除', event.detail.shapeIds);
      break;
    case 'shapeChange':
      console.log(event.detail.changeType, event.detail.shapeIds);
      break;
    case 'group':
      console.log('组合', event.detail.childIds);
      break;
    case 'ungroup':
      console.log('拆分', event.detail.childIds);
      break;
    case 'zIndexChange':
      console.log('层级', event.detail.shapeIds);
      break;
    case 'undo':
      console.log('撤销', event.detail.commandName);
      break;
    case 'redo':
      console.log('重做', event.detail.commandName);
      break;
    case 'vertexAdd':
      console.log('添加顶点', event.detail.shapeId, event.detail.index);
      break;
    case 'vertexRemove':
      console.log('删除顶点', event.detail.shapeId, event.detail.index);
      break;
    case 'hoverChange':
      console.log('hover', event.detail);
      break;
  }
});
```

### 事件类型一览

| 事件           | 类别 | 触发时机                                                                            |
| -------------- | ---- | ----------------------------------------------------------------------------------- |
| `shapeAdd`     | 数据 | 绘制、粘贴、再制                                                                    |
| `shapeRemove`  | 数据 | 删除                                                                                |
| `shapeChange`  | 数据 | move / resize / rotate / vertexEdit                                                 |
| `group`        | 数据 | Ctrl+G 组合                                                                         |
| `ungroup`      | 数据 | Ctrl+Shift+G 拆分                                                                   |
| `zIndexChange` | 数据 | 层级调整                                                                            |
| `vertexAdd`    | 数据 | 双击边线插入顶点                                                                    |
| `vertexRemove` | 数据 | 删除顶点                                                                            |
| `undo`         | 数据 | Ctrl+Z 撤销                                                                         |
| `redo`         | 数据 | Ctrl+Shift+Z 重做                                                                   |
| `hoverChange`  | 交互 | hover 状态变化（detail: `{ shapeId, handleDirection, rotateHandle, vertexIndex }`） |

### 持久化集成

```ts
// 任何数据变化都触发保存
stage.on('sceneChange', e => {
  const event = e.data as SceneEvent;
  if (event.type !== 'hoverChange') {
    saveToDisk();
  }
});
```

## 选择事件

```ts
stage.on('selectionChange', e => {
  const { selectedIds, type, affectedIds } = e.data;
  // selectedIds: ReadonlySet<string>  当前所有选中的 Shape ID
  // type: 'select' | 'deselect' | 'toggle' | 'clear' | 'boxSelect'
  // affectedIds: string[]  本次变化涉及的 ID
  console.log('选中变化:', [...selectedIds], type);
});
```

## 下一步

- [撤销重做](/guide/undo-redo) — 操作可逆
- [序列化](/guide/serialization) — 持久化存储
