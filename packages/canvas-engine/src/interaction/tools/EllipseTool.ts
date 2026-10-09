import { Vector2 } from '../../math/Vector2';
import { Ellipse } from '../../shapes/Ellipse';
import type { EllipseConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';
import type { Container } from '../../core/Container';

/**
 * EllipseTool — 拖拽绘制椭圆（中心 + rx/ry）。
 */
export class EllipseTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'ellipse';
  private _isDrawing = false;
  private _start = Vector2.ZERO;
  private _preview: Ellipse | null = null;

  /** 预览填充颜色 */
  previewFill = 'rgba(249, 226, 175, 0.3)';
  /** 预览边框颜色 */
  previewStroke = '#f9e2af';

  private _shapeLayer?: ToolOptions<EllipseConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<EllipseConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((cx: number, cy: number, rx: number, ry: number) => void) | null = null;

  constructor(opts?: ToolOptions<EllipseConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /** 鼠标按下事件，仅响应左键，记录起始角并创建预览椭圆 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._isDrawing = true;
    this._start = Vector2.from(ctx.event.worldPos);

    this._preview = new Ellipse({
      x: this._start.x,
      y: this._start.y,
      radiusX: 0,
      radiusY: 0,
      fill: this.previewFill,
      stroke: this.previewStroke,
      strokeWidth: 2,
      listening: false,
      name: '__preview_ellipse__',
    });
    const layer = ctx.stage.children[0];
    if (layer) (layer as Container).add(this._preview);
    ctx.requestRender();
  }

  /** 鼠标移动事件，根据起始点和当前点更新椭圆的中心、rx、ry */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing || !this._preview) return;
    const p = ctx.event.worldPos;
    const cx = (this._start.x + p.x) / 2;
    const cy = (this._start.y + p.y) / 2;
    this._preview.x(cx).y(cy);
    this._preview.radiusX(Math.abs(p.x - this._start.x) / 2);
    this._preview.radiusY(Math.abs(p.y - this._start.y) / 2);
    ctx.requestRender();
  }

  /** 鼠标抬起事件，完成椭圆绘制，尺寸大于阈值时创建 Ellipse 形状 */
  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;
    const p = ctx.event.worldPos;
    const rx = Math.abs(p.x - this._start.x) / 2;
    const ry = Math.abs(p.y - this._start.y) / 2;
    const cx = (this._start.x + p.x) / 2;
    const cy = (this._start.y + p.y) / 2;
    if (this._preview) {
      this._preview.remove();
      this._preview = null;
    }
    if (rx > 3 && ry > 3) {
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(new Ellipse({ x: cx, y: cy, radiusX: rx, radiusY: ry, ...extra }));
      }
      this.onComplete?.(cx, cy, rx, ry);
    }
    ctx.requestRender();
  }

  /** 取消当前绘制，移除预览椭圆并重置状态 */
  cancel(): void {
    this._isDrawing = false;
    if (this._preview) {
      this._preview.remove();
      this._preview = null;
    }
  }
}
