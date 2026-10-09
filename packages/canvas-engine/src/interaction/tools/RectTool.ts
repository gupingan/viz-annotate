import { Vector2 } from '../../math/Vector2';
import { Rect } from '../../shapes/Rect';
import type { RectConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * RectTool — 拖拽绘制矩形（任意方向）。
 *
 * 使用方式：
 * ```ts
 * new RectTool({
 *   shapeLayer: layer,
 *   shapeConfig: () => ({ fill: '#89b4fa', stroke: '#4f8ef7', strokeWidth: 2 }),
 * })
 * ```
 */
export class RectTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'rectangle';
  private _isDrawing = false;
  private _start = Vector2.ZERO;
  private _current = Vector2.ZERO;

  /** 预览边框颜色 */
  previewColor = '#89b4fa';
  /** 预览填充颜色 */
  previewFill = 'rgba(137, 180, 250, 0.15)';

  private _shapeLayer?: ToolOptions<RectConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<RectConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((x: number, y: number, width: number, height: number) => void) | null = null;

  constructor(opts?: ToolOptions<RectConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /** 鼠标按下事件，仅响应左键，记录起始点并开始绘制 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._isDrawing = true;
    this._start = Vector2.from(ctx.event.worldPos);
    this._current = this._start;
    ctx.requestRender();
  }

  /** 鼠标移动事件，更新当前点位置并请求重绘 */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._current = Vector2.from(ctx.event.worldPos);
    ctx.requestRender();
  }

  /** 鼠标抬起事件，完成矩形绘制，尺寸大于阈值时创建 Rect 形状 */
  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;
    const x = Math.min(this._start.x, this._current.x);
    const y = Math.min(this._start.y, this._current.y);
    const w = Math.abs(this._current.x - this._start.x);
    const h = Math.abs(this._current.y - this._start.y);
    if (w > 3 && h > 3) {
      // 默认绘形状
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(new Rect({ x, y, width: w, height: h, ...extra }));
      }
      this.onComplete?.(x, y, w, h);
    }
    ctx.requestRender();
  }

  /** 取消当前绘制，重置状态 */
  cancel(): void {
    this._isDrawing = false;
  }

  /** 绘制矩形预览（虚线边框 + 半透明填充） */
  drawPreview(ctx: CanvasRenderingContext2D): void {
    if (!this._isDrawing) return;
    const x = Math.min(this._start.x, this._current.x);
    const y = Math.min(this._start.y, this._current.y);
    const w = Math.abs(this._current.x - this._start.x);
    const h = Math.abs(this._current.y - this._start.y);

    ctx.fillStyle = this.previewFill;
    ctx.strokeStyle = this.previewColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }
}
