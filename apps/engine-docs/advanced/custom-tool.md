# 自定义工具

通过实现 `IInteractionTool` 接口扩展引擎。

## 接口

```ts
interface IInteractionTool {
  readonly name: string;
  readonly keyBindings?: Record<string, string | ((e: KeyboardEvent) => boolean | void)>;

  onActivate?(): void;
  onDeactivate?(): void;

  onMouseDown(ctx: ToolContext): void;
  onMouseMove(ctx: ToolContext): void;
  onMouseUp(ctx: ToolContext): void;
  onDblClick?(ctx: ToolContext): void;
  onKeyDown?(e: KeyboardEvent, ctx: ToolContext): void;

  cancel?(): void;
  drawPreview?(ctx: CanvasRenderingContext2D, info: ViewportInfo): void;
}
```

## ToolContext

工具方法接收的上下文对象：

```ts
interface ToolContext {
  event: ToolEvent; // 原始事件 + 世界坐标
  viewport: ViewportController;
  selection: SelectionManager;
  stage: Stage;
  target: Shape | null; // 命中的形状
  requestRender(): void; // 请求重绘
  emitSceneEvent(event): void; // 触发场景事件
}
```

## 示例：星形工具

```ts
import { Polygon } from '@viz-annotate/canvas-engine';
import type { IInteractionTool, ToolContext } from '@viz-annotate/canvas-engine';

function createStarPoints(cx: number, cy: number, outerR: number): Array<{ x: number; y: number }> {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const angle = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : outerR * 0.4;
    pts.push({ x: cx + r * Math.cos(angle), y: cy - r * Math.sin(angle) });
  }
  return pts;
}

class StarTool implements IInteractionTool {
  readonly name = 'star';
  private _isDrawing = false;
  private _startPos = { x: 0, y: 0 };

  constructor(private shapeLayer: Layer) {}

  isActive(): boolean {
    return this._isDrawing;
  }

  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._startPos = { ...ctx.event.worldPos };
    this._isDrawing = true;
    ctx.requestRender();
  }

  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    ctx.requestRender();
  }

  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;

    const pts = createStarPoints(this._startPos.x, this._startPos.y, 40);
    this.shapeLayer.add(
      new Polygon({
        points: pts,
        closed: true,
        fill: 'rgba(249, 226, 175, 0.6)',
        stroke: '#f9e2af',
        strokeWidth: 2,
        name: 'star',
      }),
    );
    // ToolManager 自动检测新形状并创建 undo 命令
    ctx.requestRender();
  }

  cancel(): void {
    this._isDrawing = false;
  }

  drawPreview(
    ctx: CanvasRenderingContext2D,
    info: { scale: number; offsetX: number; offsetY: number },
  ): void {
    if (!this._isDrawing) return;
    const { scale, offsetX, offsetY } = info;
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    const pts = createStarPoints(this._startPos.x, this._startPos.y, 40);
    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(249, 226, 175, 0.8)';
    ctx.lineWidth = 2 / scale;
    ctx.setLineDash([4 / scale, 4 / scale]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
}

// 注册
stage.getToolManager().register(new StarTool(shapeLayer));
stage.getToolManager().setActive('star');
```

## keyBindings

工具声明快捷键，激活时自动注册，失活时自动注销：

```ts
class MyTool implements IInteractionTool {
  readonly name = 'my-tool';
  readonly keyBindings = {
    delete: e => {
      this.removeSelected();
      return true;
    },
    'ctrl+g': 'group', // 字符串值 → 引用内置 group 动作
  };
}
```

## 撤销集成

工具在 `onMouseDown` 或 `onMouseUp` 中创建的形状会被 ToolManager 自动检测，无需手动调用 `pushUndo`。

对于 ToolManager 无法自动检测的操作（如复合形状），手动推入：

```ts
import { AddShapeCommand } from '@viz-annotate/canvas-engine';

ctx.stage.undoManager.pushUndo(new AddShapeCommand(shape, layer));
```
