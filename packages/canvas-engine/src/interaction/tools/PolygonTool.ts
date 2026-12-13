import { Vector2 } from '../../math/Vector2';
import { Polygon } from '../../shapes/Polygon';
import type { PolygonConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * PolygonTool — 逐一点击放点，双击或首点闭合。
 *
 * 沿用桌面端旧画布实现的 polygon 绘制逻辑：
 * - polygonPoints 存放已放置的顶点
 * - currentPoint 跟踪鼠标当前位置（用于预览连线）
 * - drawPreview 直接绘制到 canvas（不创建临时 Shape）
 */
export class PolygonTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'polygon';
  private _isDrawing = false;
  private _points: Array<{ x: number; y: number }> = [];
  private _currentPoint: { x: number; y: number } | null = null;
  private _lastClickTime = 0;

  /** 预览线条颜色 */
  previewColor = '#f38ba8';
  /** 预览线条宽度 */
  previewLineWidth = 2;
  /** 顶点标记半径 */
  markerRadius = 4;
  /** 首点闭合距离阈值（世界坐标） */
  closeThreshold = 12; // 首点闭合距离（世界坐标）

  private _shapeLayer?: ToolOptions<PolygonConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<PolygonConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((points: Array<{ x: number; y: number }>) => void) | null = null;

  constructor(opts?: ToolOptions<PolygonConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /**
   * 鼠标按下事件。
   * - 左键点击：添加顶点
   * - 双击（320ms 内连续点击）：完成多边形
   * - 接近首点：自动闭合
   */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    const p = ctx.event.worldPos;
    const now = performance.now();

    // 双击闭合
    if (now - this._lastClickTime < 320 && this._points.length >= 3) {
      this._finish(ctx);
      return;
    }
    this._lastClickTime = now;

    // 首点闭合检测
    if (this._points.length >= 3) {
      const first = this._points[0]!;
      const dist = Vector2.from(p).distanceTo(Vector2.from(first));
      if (dist < this.closeThreshold / ctx.viewport.scale) {
        this._finish(ctx);
        return;
      }
    }

    this._points.push({ x: p.x, y: p.y });
    this._isDrawing = true;
    ctx.requestRender();
  }

  /** 鼠标移动事件，更新当前鼠标位置用于预览连线 */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._currentPoint = { x: ctx.event.worldPos.x, y: ctx.event.worldPos.y };
    ctx.requestRender();
  }

  /** 鼠标抬起事件（多边形工具无需处理） */
  onMouseUp(): void {}

  /** 双击事件，当已放置 3 个及以上顶点时完成多边形 */
  onDblClick(ctx: ToolContext): void {
    if (this._isDrawing && this._points.length >= 3) {
      this._finish(ctx);
    }
  }

  /** 双击被别处吃掉时，撤掉那两次点击放下的点 */
  onForeignDblClick(): void {
    this._points.pop();
    this._points.pop();
    if (this._points.length === 0) {
      this._isDrawing = false;
      this._currentPoint = null;
    }
  }

  /** 键盘按下事件，Delete/Backspace 删除最后一个放置点 */
  onKeyDown(e: KeyboardEvent, ctx: ToolContext): void {
    // Delete/Backspace：删除最后一个放置点
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      this._isDrawing &&
      this._points.length > 0
    ) {
      e.preventDefault();
      this._points.pop();
      if (this._points.length === 0) {
        this._isDrawing = false;
        this._currentPoint = null;
      }
      ctx.requestRender();
    }
  }

  /** 取消当前绘制，清空所有已放置的顶点并重置状态 */
  cancel(): void {
    this._isDrawing = false;
    this._points = [];
    this._currentPoint = null;
  }

  /**
   * 绘制多边形预览（直接操作 canvas context）。
   * 沿用桌面端旧画布实现 drawPreview() 的 polygon 部分。
   */
  drawPreview(ctx: CanvasRenderingContext2D, info: { scale: number }): void {
    const pts = this._points;
    if (pts.length === 0) return;

    const color = this.previewColor;
    const lw = this.previewLineWidth;

    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.setLineDash([6, 4]);

    // 绘制已放置点之间的连线
    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
    }
    // 从最后一个已放置点到鼠标当前位置
    if (this._currentPoint) {
      ctx.lineTo(this._currentPoint.x, this._currentPoint.y);
    }
    // ≥3 点时画回到首点的预览闭合线
    if (pts.length >= 3) {
      ctx.lineTo(pts[0]!.x, pts[0]!.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // 闭合检测阈值（与 onMouseDown 一致：screen pixels / viewport scale）
    const closeThresholdWorld = this.closeThreshold / info.scale;

    // 绘制顶点标记
    const hoverClose =
      pts.length >= 3 &&
      this._currentPoint &&
      Vector2.from(this._currentPoint).distanceTo(Vector2.from(pts[0]!)) < closeThresholdWorld;

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i]!;
      const r = i === 0 && hoverClose ? this.markerRadius + 2 : this.markerRadius;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      if (i === 0 && !hoverClose) {
        // 首点：空心圆（闭合目标）
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.fill();
      }
    }

    // 鼠标当前位置的小点
    if (this._currentPoint) {
      ctx.beginPath();
      ctx.arc(this._currentPoint.x, this._currentPoint.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  private _finish(ctx: ToolContext): void {
    this._isDrawing = false;
    this._currentPoint = null;
    if (this._points.length >= 3) {
      const pts = this._points.map(p => ({ ...p }));
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(new Polygon({ points: pts, closed: true, ...extra }));
      }
      this.onComplete?.(pts);
    }
    this._points = [];
    ctx.requestRender();
  }
}
