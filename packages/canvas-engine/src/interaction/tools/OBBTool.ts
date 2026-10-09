import { Vector2 } from '../../math/Vector2';
import { OBB } from '../../shapes/OBB';
import type { PolygonConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * OBBTool — 旋转矩形（拖拽创建，创建后支持旋转）。
 * 以 4 个角点表示。
 */
export class OBBTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'obb';
  private _isDrawing = false;
  private _start = Vector2.ZERO;
  private _current = Vector2.ZERO;

  /** 预览边框颜色 */
  previewColor = '#f9e2af';

  private _shapeLayer?: ToolOptions<PolygonConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<PolygonConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete:
    | ((
        points: Array<{ x: number; y: number }>,
        cx: number,
        cy: number,
        w: number,
        h: number,
        angle: number,
      ) => void)
    | null = null;

  constructor(opts?: ToolOptions<PolygonConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /** 鼠标按下事件，仅响应左键，记录起始角点 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._isDrawing = true;
    this._start = Vector2.from(ctx.event.worldPos);
    this._current = this._start;
    ctx.requestRender();
  }

  /** 鼠标移动事件，更新当前角点位置并请求重绘 */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._current = Vector2.from(ctx.event.worldPos);
    ctx.requestRender();
  }

  /** 鼠标抬起事件，完成旋转矩形绘制，尺寸大于阈值时创建 OBB 形状 */
  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;
    const w = Math.abs(this._current.x - this._start.x);
    const h = Math.abs(this._current.y - this._start.y);
    const cx = (this._start.x + this._current.x) / 2;
    const cy = (this._start.y + this._current.y) / 2;
    const x1 = Math.min(this._start.x, this._current.x);
    const y1 = Math.min(this._start.y, this._current.y);
    const x2 = Math.max(this._start.x, this._current.x);
    const y2 = Math.max(this._start.y, this._current.y);
    const pts = [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ];
    if (w > 3 && h > 3) {
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(new OBB({ points: pts, ...extra }));
      }
      this.onComplete?.(pts, cx, cy, w, h, 0);
    }
    ctx.requestRender();
  }

  /** 取消当前绘制，重置状态 */
  cancel(): void {
    this._isDrawing = false;
  }

  /** 绘制旋转矩形预览（虚线边框 + 半透明填充） */
  drawPreview(ctx: CanvasRenderingContext2D): void {
    if (!this._isDrawing) return;
    const x = Math.min(this._start.x, this._current.x);
    const y = Math.min(this._start.y, this._current.y);
    const w = Math.abs(this._current.x - this._start.x);
    const h = Math.abs(this._current.y - this._start.y);
    ctx.fillStyle = 'rgba(249, 226, 175, 0.15)';
    ctx.strokeStyle = this.previewColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }
}
