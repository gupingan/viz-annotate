# 撤销重做

viz-annotate 内置基于 Command Pattern 的撤销重做系统。

## 使用

```ts
// 键盘快捷键（自动绑定）
// Ctrl+Z → 撤销
// Ctrl+Shift+Z / Ctrl+Y → 重做

// API 调用
stage.undoManager.undo(); // 撤销
stage.undoManager.redo(); // 重做
stage.undoManager.canUndo; // boolean
stage.undoManager.canRedo; // boolean
stage.undoManager.undoDepth; // 当前栈深度
stage.undoManager.redoDepth;

// 清空栈
stage.undoManager.clear();
```

## 配置

```ts
const stage = new Stage({
  undoStackSize: 200, // 默认 100
});

// 运行时修改
stage.undoManager.maxSteps = 500;
```

## 覆盖的操作

| 操作     | Command               | 触发方式             |
| -------- | --------------------- | -------------------- |
| 创建形状 | `AddShapeCommand`     | 绘制完成（自动检测） |
| 删除形状 | `RemoveShapeCommand`  | Delete/Backspace     |
| 移动形状 | `MoveShapeCommand`    | 拖拽移动             |
| 缩放形状 | `ResizeShapeCommand`  | 拖拽 handle          |
| 旋转形状 | `RotateShapeCommand`  | 拖拽旋转 handle      |
| 编辑顶点 | `EditVertexCommand`   | 拖拽顶点             |
| 插入顶点 | `InsertVertexCommand` | 双击边线             |
| 删除顶点 | `DeleteVertexCommand` | 选中顶点 + Delete    |
| 组合     | `GroupCommand`        | Ctrl+G               |
| 取消组合 | `UngroupCommand`      | Ctrl+Shift+G         |
| 批量操作 | `BatchCommand`        | 多选移动/对齐        |

## 自动检测

ToolManager 在 `mouseUp` 时自动检测新创建的形状，无需工具显式调用。

```ts
// 工具中创建形状后，无需手动 pushUndo
// ToolManager._handleMouseUpInner 会自动检测并创建 AddShapeCommand
```

## 外部命令

对于引擎无法自动检测的操作（如应用层的数据导入），使用 `pushUndo`：

```ts
import { AddShapeCommand } from '@viz-annotate/canvas-engine';

const shape = new Rect({ ... });
layer.add(shape);
// 操作已执行，仅推入撤销栈
stage.undoManager.pushUndo(new AddShapeCommand(shape, layer));
```

## SceneEvent

撤销/重做会触发 `sceneChange` 事件：

```ts
stage.on('sceneChange', e => {
  if (e.data.type === 'undo') console.log('撤销:', e.data.detail.commandName);
  if (e.data.type === 'redo') console.log('重做:', e.data.detail.commandName);
});
```
