import { NumberBadge } from '../../shapes/NumberBadge';
import type { NumberBadgeConfig } from '../../types';
import type { IInteractionTool, ToolConfig, ToolContext, ToolOptions } from '../types';
import { AddShapeCommand } from '../commands/AddShapeCommand';

/**
 * OrderTool — 单击放置序号（圆形包围的数字），自动递增。
 */
export class OrderTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'order';

  private _nextNumber = 1;
  /** 序号徽章的半径（世界坐标） */
  radius = 16;

  /** 序号变化回调（放置后或手动修改时触发） */
  onNumberChange: ((num: number) => void) | null = null;

  private _shapeLayer?: ToolOptions<NumberBadgeConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<NumberBadgeConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((x: number, y: number, number: number) => void) | null = null;

  constructor(opts?: ToolOptions<NumberBadgeConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 当前序号（可读可写），设置时自动取整并触发 onNumberChange 回调 */
  get nextNumber(): number {
    return this._nextNumber;
  }
  set nextNumber(val: number) {
    this._nextNumber = Math.max(1, Math.floor(val));
    this.onNumberChange?.(this._nextNumber);
  }

  /** 始终返回 false，此工具无需持续活跃状态 */
  isActive(): boolean {
    return false;
  }

  /**
   * 动态配置工具参数。
   * 支持的配置项：startNumber（起始序号）、radius（徽章半径）
   */
  setConfig(config: ToolConfig): void {
    if (config.startNumber != null) this._nextNumber = config.startNumber as number;
    if (config.radius != null) this.radius = config.radius as number;
  }

  /** 鼠标按下事件，仅响应左键，在点击位置放置序号徽章并自动递增序号 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    const p = ctx.event.worldPos;
    const num = this._nextNumber++;

    if (this._shapeLayer) {
      const extra = this._shapeConfig?.() ?? {};
      const badge = new NumberBadge({
        x: p.x,
        y: p.y,
        radius: this.radius,
        number: num,
        ...extra,
      });
      this._shapeLayer.add(badge);
      // 录入撤销栈（onMouseDown 创建形状，不走 ToolManager 自动检测）
      ctx.stage.undoManager.pushUndo(new AddShapeCommand(badge, this._shapeLayer as any));
    }
    this.onComplete?.(p.x, p.y, num);
    this.onNumberChange?.(this._nextNumber);
    ctx.requestRender();
  }

  /** 鼠标移动事件（单击放置工具，无需处理） */
  onMouseMove(): void {}
  /** 鼠标抬起事件（单击放置工具，无需处理） */
  onMouseUp(): void {}
  /** 取消操作（单击放置工具，无需处理） */
  cancel(): void {}

  /** 重置序号计数到指定起始值 */
  reset(startNumber: number = 1): void {
    this._nextNumber = startNumber;
  }
}
