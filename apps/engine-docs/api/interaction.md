# 交互 API

## ToolManager

工具注册、切换与事件路由中心。

```ts
// 通过懒加载 getter 访问
const toolMgr = stage.getToolManager();
```

### 属性

```ts
toolMgr.activeTool: IInteractionTool | null  // 当前活动工具
toolMgr.pointerMode: PointerMode             // PointerMode 实例（只读）
toolMgr.pointerMode.handleSize: number       // resize handle 检测半径，屏幕像素（默认 6）
toolMgr.keyManager: KeyboardShortcutManager  // 快捷键管理器
toolMgr.cursorManager: CursorManager         // 光标管理器
```

### 方法

```ts
// 工具注册
toolMgr.register(tool: IInteractionTool): void
toolMgr.unregister(name: string): void

// 工具切换
toolMgr.setActive(name: string, config?: ToolConfig): void
```

## SelectionManager

```ts
const selection = stage.getSelectionManager();

// 事件
selection.on('change', (e: SelectionChange) => {
  console.log('选中变化:', [...e.selectedIds], e.type);
});

// 选中操作（参数为 Shape._id 字符串）
selection.select(id: string, addToSelection?: boolean): void
selection.deselect(id: string): void
selection.toggle(id: string): void
selection.clearSelection(): void

// 框选
selection.boxSelect(worldRect: IRect, stage: Stage, addToSelection?: boolean): Shape[]

// 查询
selection.selectedIds: ReadonlySet<string>  // 所有选中 ID
selection.has(id: string): boolean
selection.hasSelection: boolean
selection.count: number

// Group 编辑模式
selection.editingGroupId: string | null
selection.isEditingGroup: boolean
selection.enterEditMode(groupId: string): void
selection.exitEditMode(): void
```

### SelectionChange

```ts
interface SelectionChange {
  selectedIds: ReadonlySet<string>;
  type: 'select' | 'deselect' | 'toggle' | 'clear' | 'boxSelect';
  affectedIds: string[];
}
```

## KeyboardShortcutManager

```ts
const keyMgr = stage.getToolManager().keyManager;

// 注册动作
keyMgr.registerAction({
  name: 'my-action',
  combo: 'ctrl+k',
  scope: 'window',   // 'window'（默认）| 'canvas'
  handler: () => { /* ... */ },
});

// 注销动作
keyMgr.unregisterAction('my-action');

// 运行时修改
keyMgr.setCombo('undo', 'cmd+z');    // 重映射快捷键
keyMgr.setHandler('delete', (e) => { /* ... */ });  // 替换 handler
keyMgr.disable('delete');             // 禁用
keyMgr.enable('delete');              // 启用

// 查询
keyMgr.getAction(name: string): ShortcutAction | undefined
keyMgr.getActions(): ShortcutAction[]
keyMgr.getActionByCombo(combo: string): ShortcutAction | undefined
```

### 工具快捷键声明

工具通过 `keyBindings` 属性声明快捷键，激活时自动注册，失活时自动注销：

```ts
const myTool: IInteractionTool = {
  name: 'my-tool',
  keyBindings: {
    delete: e => {
      this.removeSelected();
      return true;
    }, // 函数 → 直接执行
    'ctrl+g': 'group', // 字符串 → 引用内置动作
  },
};
```

## AlignmentManager

纯静态工具类，无状态。用于多形状对齐/分布。

```ts
import { AlignmentManager } from '@viz-annotate/canvas-engine';

// 对齐（至少 2 个形状，第 3 参数为 UndoRedoManager）
AlignmentManager.align(shapes, 'left', undoManager);
AlignmentManager.align(shapes, 'center', undoManager);
AlignmentManager.align(shapes, 'right', undoManager);
AlignmentManager.align(shapes, 'top', undoManager);
AlignmentManager.align(shapes, 'middle', undoManager);
AlignmentManager.align(shapes, 'bottom', undoManager);

// 分布（至少 3 个形状，通过同一个 align 方法 + distribute 模式）
AlignmentManager.align(shapes, 'distribute-h', undoManager); // 水平等间距
AlignmentManager.align(shapes, 'distribute-v', undoManager); // 垂直等间距
```

所有操作自动创建 `MoveShapeCommand`，支持撤销重做。Polygon 形状的 `_points` 会同步移动。

## SnapManager

吸附管理器，支持网格吸附和形状边缘吸附。

```ts
const snapMgr = stage.snapManager;

// 配置
snapMgr.setConfig({
  enabled: true, // 总开关（默认 false）
  gridSize: 20, // 网格大小（世界坐标，默认 20）
  threshold: 8, // 吸附距离（屏幕像素，默认 8）
  gridSnap: true, // 启用网格吸附
  edgeSnap: true, // 启用边缘吸附
});

// 运行时开关
snapMgr.enabled = false;
snapMgr.gridSize = 10;

// 吸附计算
const result = snapMgr.snapPosition(
  x,
  y, // 当前位置（世界坐标）
  shapes, // 场景中的形状（用于边缘吸附）
  viewportScale, // 视口缩放（屏幕像素阈值自动转换）
  excludeIds, // 可选，排除的形状 ID
);
// → { x, y, guides: SnapGuide[] }

interface SnapGuide {
  axis: 'h' | 'v'; // 水平/垂直参考线
  position: number; // 位置（世界坐标）
}
```

## ViewportController

```ts
// 通常通过 stage.viewport 访问
const vp = stage.viewport;
```

### 只读属性

| 属性      | 类型     | 说明                   |
| --------- | -------- | ---------------------- |
| `scale`   | `number` | 当前缩放比             |
| `offsetX` | `number` | 水平偏移量（屏幕像素） |
| `offsetY` | `number` | 垂直偏移量（屏幕像素） |

### 回调

```ts
/** 每次 pan/zoom/fitToRect/resetToCenter 后自动调用 */
vp.onChange: (() => void) | null
```

### 方法

```ts
// 状态
vp.getState(): { scale: number; offsetX: number; offsetY: number }
vp.setScaleLimits(min: number, max: number): void  // 默认 0.05 ~ 50

// 变换
vp.pan(dx: number, dy: number): void
vp.zoomAt(screenPoint: Vector2, factor: number): void       // 以屏幕点为中心缩放
vp.zoom(factor: number, canvasWidth: number, canvasHeight: number): void  // 以画布中心缩放
vp.fitToRect(worldRect: IRect, canvasWidth: number, canvasHeight: number, margin?: number): void
vp.resetToCenter(worldCenter: Vector2, canvasWidth: number, canvasHeight: number): void

// 坐标转换
vp.screenToWorld(screenX: number, screenY: number): Vector2
vp.worldToScreen(worldX: number, worldY: number): Vector2

// Canvas Context（外部直接操作 ctx 时使用）
vp.applyToContext(ctx: CanvasRenderingContext2D): void        // 累加式 translate + scale
vp.setTransform(ctx: CanvasRenderingContext2D, pixelRatio: number): void  // 自包含式 setTransform
```

## UndoRedoManager

```ts
const undoMgr = stage.undoManager;

undoMgr.undo(): void
undoMgr.redo(): void

// 查询（属性，非方法）
undoMgr.canUndo: boolean      // 是否可撤销
undoMgr.canRedo: boolean      // 是否可重做
undoMgr.undoDepth: number     // undo 栈深度
undoMgr.redoDepth: number     // redo 栈深度

// 配置
undoMgr.maxSteps: number      // 最大撤销步数（getter/setter，默认 100）

// 手动推入命令（操作已执行，仅推入撤销栈）
undoMgr.pushUndo(command: Command): void

// 清空
undoMgr.clear(): void
```

## 内置工具

| 工具            | 说明                               |
| --------------- | ---------------------------------- |
| `PointerTool`   | 选择、移动、resize、框选、顶点编辑 |
| `RectTool`      | 拖拽绘制矩形                       |
| `CircleTool`    | 拖拽绘制圆形                       |
| `EllipseTool`   | 拖拽绘制椭圆                       |
| `PolygonTool`   | 逐点绘制多边形（双击/首点闭合）    |
| `LineTool`      | 逐点绘制折线                       |
| `PointTool`     | 单击放置关键点                     |
| `TextTool`      | 文本标注                           |
| `OBBTool`       | 拖拽绘制旋转矩形                   |
| `FixedOBBTool`  | 预设宽高+锚点+角度的 OBB           |
| `LineOBBTool`   | 主轴线定位 OBB                     |
| `FixedRectTool` | 预设宽高+锚点的矩形                |
| `PoseRectTool`  | bbox + 骨骼关键点放置              |
| `OrderTool`     | 数字编号标注（NumberBadge）        |
