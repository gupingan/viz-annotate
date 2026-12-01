import { OBB } from '../../shapes/OBB';
import type { PolygonConfig } from '../../types';
import type { IInteractionTool, ToolConfig, ToolContext, ToolOptions } from '../types';
import type { AnchorType } from './FixedRectTool';

/**
 * FixedOBBTool — 预设宽高+锚点+角度，单击放置旋转矩形。
 * 以 Polygon（4 个旋转顶点）表示。
 */
export class FixedOBBTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'fixed_obb';

  /** 预设矩形宽度（世界坐标） */
  width = 100;
  /** 预设矩形高度（世界坐标） */
  height = 100;
  /** 锚点类型：决定点击位置对应矩形的哪个位置 */
  anchor: AnchorType = 'center';
  /** 旋转角度，弧度 */
  angle = 0;

  private _shapeLayer?: ToolOptions<PolygonConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<PolygonConfig>['shapeConfig'];

  /** 放置完成后调用，传角点与中心；参数个数与其他绘制工具不一致 */
  onComplete: ((points: Array<{ x: number; y: number }>, cx: number, cy: number) => void) | null =
    null;

  constructor(opts?: ToolOptions<PolygonConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 始终返回 false，此工具无需持续活跃状态 */
  isActive(): boolean {
    return false;
  }

  /**
   * 动态配置工具参数。
   * 支持 width、height、anchor、angle。angle 这个键传度数，写进字段时换算成弧度。
   */
  setConfig(config: ToolConfig): void {
    if (config.width != null) this.width = config.width as number;
    if (config.height != null) this.height = config.height as number;
    if (config.anchor != null) this.anchor = config.anchor as AnchorType;
    if (config.angle != null) this.angle = ((config.angle as number) * Math.PI) / 180;
  }

  /** 鼠标按下事件，仅响应左键，根据锚点和角度计算旋转矩形的 4 个角点后放置 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    const p = ctx.event.worldPos;
    const { cx, cy } = this._calcCenter(p.x, p.y);
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    const hw = this.width / 2;
    const hh = this.height / 2;
    const corners = [
      { x: -hw, y: -hh },
      { x: hw, y: -hh },
      { x: hw, y: hh },
      { x: -hw, y: hh },
    ].map(c => ({ x: cx + c.x * cos - c.y * sin, y: cy + c.x * sin + c.y * cos }));

    if (this._shapeLayer) {
      const extra = this._shapeConfig?.() ?? {};
      this._shapeLayer.add(new OBB({ points: corners, ...extra }));
    }
    this.onComplete?.(corners, cx, cy);
    ctx.requestRender();
  }

  /** 鼠标移动事件（单击放置工具，无需处理） */
  onMouseMove(): void {}
  /** 鼠标抬起事件（单击放置工具，无需处理） */
  onMouseUp(): void {}
  /** 取消操作（单击放置工具，无需处理） */
  cancel(): void {}

  private _calcCenter(clickX: number, clickY: number): { cx: number; cy: number } {
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    let lx = 0,
      ly = 0;
    switch (this.anchor) {
      case 'center':
        break;
      case 'tl':
        lx = this.width / 2;
        ly = this.height / 2;
        break;
      case 'tr':
        lx = -this.width / 2;
        ly = this.height / 2;
        break;
      case 'bl':
        lx = this.width / 2;
        ly = -this.height / 2;
        break;
      case 'br':
        lx = -this.width / 2;
        ly = -this.height / 2;
        break;
    }
    return {
      cx: clickX + lx * cos - ly * sin,
      cy: clickY + lx * sin + ly * cos,
    };
  }
}
