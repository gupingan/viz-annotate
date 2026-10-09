import { Vector2 } from '../../math/Vector2';
import { Point } from '../../shapes/Point';
import type { PointConfig } from '../../types';
import type { IInteractionTool, ToolContext, ToolOptions } from '../types';

/**
 * PointTool — 单击放置点标记。
 * 选中后可拖拽移动位置。
 */
export class PointTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'point';
  private _placed = false;

  private _shapeLayer?: ToolOptions<PointConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<PointConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((x: number, y: number) => void) | null = null;

  constructor(opts?: ToolOptions<PointConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 始终返回 false，此工具无需持续活跃状态 */
  isActive(): boolean {
    return false;
  }

  /** 鼠标按下事件，仅响应左键，在点击位置放置点标记形状 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    const p = ctx.event.worldPos;
    this._placed = true;

    if (this._shapeLayer) {
      const extra = this._shapeConfig?.() ?? {};
      this._shapeLayer.add(new Point({ x: p.x, y: p.y, ...extra }));
    }
    this.onComplete?.(p.x, p.y);
    ctx.requestRender();
  }

  /** 鼠标移动事件（单击放置工具，无需处理） */
  onMouseMove(): void {}
  /** 鼠标抬起事件（单击放置工具，无需处理） */
  onMouseUp(): void {}
  /** 取消操作，重置已放置状态 */
  cancel(): void {
    this._placed = false;
  }
}
