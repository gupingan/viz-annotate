import { Vector2 } from '../../math/Vector2';
import { Line } from '../../shapes/Line';
import type { LineConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * LineTool — 拖拽绘制线段。
 * 预览通过 drawPreview 直接绘制。
 */
export class LineTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'line';
  private _isDrawing = false;
  private _start = Vector2.ZERO;
  private _current = Vector2.ZERO;

  /** 预览线条颜色 */
  previewColor = '#89dceb';

  private _shapeLayer?: ToolOptions<LineConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<LineConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((x1: number, y1: number, x2: number, y2: number) => void) | null = null;

  constructor(opts?: ToolOptions<LineConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /** 鼠标按下事件，仅响应左键，记录线段起点 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._isDrawing = true;
    this._start = Vector2.from(ctx.event.worldPos);
    this._current = this._start;
    ctx.requestRender();
  }

  /** 鼠标移动事件，更新线段终点位置并请求重绘 */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._current = Vector2.from(ctx.event.worldPos);
    ctx.requestRender();
  }

  /** 鼠标抬起事件，完成线段绘制，长度大于阈值时创建 Line 形状 */
  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;
    const dist = this._current.distanceTo(this._start);
    if (dist > 3) {
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(new Line({ points: [this._start, this._current], ...extra }));
      }
      this.onComplete?.(this._start.x, this._start.y, this._current.x, this._current.y);
    }
    ctx.requestRender();
  }

  /** 取消当前绘制，重置状态 */
  cancel(): void {
    this._isDrawing = false;
  }

  /** 绘制线段预览（虚线 + 端点标记圆） */
  drawPreview(ctx: CanvasRenderingContext2D): void {
    if (!this._isDrawing) return;
    ctx.strokeStyle = this.previewColor;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(this._start.x, this._start.y);
    ctx.lineTo(this._current.x, this._current.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 端点标记
    ctx.fillStyle = this.previewColor;
    ctx.beginPath();
    ctx.arc(this._start.x, this._start.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(this._current.x, this._current.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}
