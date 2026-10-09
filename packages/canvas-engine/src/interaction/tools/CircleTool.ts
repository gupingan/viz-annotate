import { Vector2 } from '../../math/Vector2';
import { Circle } from '../../shapes/Circle';
import type { CircleConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';
import type { Container } from '../../core/Container';

/**
 * CircleTool — 拖拽绘制圆（圆心 + 半径）。
 */
export class CircleTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'circle';
  private _isDrawing = false;
  private _center = Vector2.ZERO;
  private _preview: Circle | null = null;

  /** 预览填充颜色 */
  previewFill = 'rgba(203, 166, 247, 0.3)';
  /** 预览边框颜色 */
  previewStroke = '#cba6f7';

  private _shapeLayer?: ToolOptions<CircleConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<CircleConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((cx: number, cy: number, radius: number) => void) | null = null;

  constructor(opts?: ToolOptions<CircleConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前是否正在绘制 */
  isActive(): boolean {
    return this._isDrawing;
  }

  /** 鼠标按下事件，仅响应左键，记录圆心并创建预览圆形 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    this._isDrawing = true;
    this._center = Vector2.from(ctx.event.worldPos);

    this._preview = new Circle({
      x: this._center.x,
      y: this._center.y,
      radius: 0,
      fill: this.previewFill,
      stroke: this.previewStroke,
      strokeWidth: 2,
      listening: false,
      name: '__preview_circle__',
    });
    const layer = ctx.stage.children[0];
    if (layer) (layer as Container).add(this._preview);
    ctx.requestRender();
  }

  /** 鼠标移动事件，根据鼠标与圆心的距离更新预览半径 */
  onMouseMove(ctx: ToolContext): void {
    if (!this._isDrawing || !this._preview) return;
    const r = Vector2.from(ctx.event.worldPos).distanceTo(this._center);
    this._preview.radius(r);
    ctx.requestRender();
  }

  /** 鼠标抬起事件，完成圆形绘制，半径大于阈值时创建 Circle 形状 */
  onMouseUp(ctx: ToolContext): void {
    if (!this._isDrawing) return;
    this._isDrawing = false;
    const r = Vector2.from(ctx.event.worldPos).distanceTo(this._center);
    if (this._preview) {
      this._preview.remove();
      this._preview = null;
    }
    if (r > 3) {
      if (this._shapeLayer) {
        const extra = this._shapeConfig?.() ?? {};
        this._shapeLayer.add(
          new Circle({ x: this._center.x, y: this._center.y, radius: r, ...extra }),
        );
      }
      this.onComplete?.(this._center.x, this._center.y, r);
    }
    ctx.requestRender();
  }

  /** 取消当前绘制，移除预览圆形并重置状态 */
  cancel(): void {
    this._isDrawing = false;
    if (this._preview) {
      this._preview.remove();
      this._preview = null;
    }
  }
}
