import { Vector2 } from '../../math/Vector2';
import { Rect } from '../../shapes/Rect';
import type { RectConfig } from '../../types';
import type { IInteractionTool, ToolConfig, ToolContext, ToolOptions } from '../types';

/** 锚点类型 */
export type AnchorType = 'center' | 'tl' | 'tr' | 'bl' | 'br';

/**
 * FixedRectTool — 预设宽高+锚点，单击放置矩形。
 * 锚点类型：center / tl / tr / bl / br
 */
export class FixedRectTool implements IInteractionTool {
  /** 工具名称标识符 */
  readonly name = 'fixed_rect';

  /** 预设矩形宽度（世界坐标） */
  width = 100;
  /** 预设矩形高度（世界坐标） */
  height = 100;
  /** 锚点类型：决定点击位置对应矩形的哪个位置 */
  anchor: AnchorType = 'center';

  /** 预览填充颜色 */
  previewFill = 'rgba(137, 180, 250, 0.4)';
  /** 预览边框颜色 */
  previewStroke = '#89b4fa';

  private _shapeLayer?: ToolOptions<RectConfig>['shapeLayer'];
  private _shapeConfig?: ToolOptions<RectConfig>['shapeConfig'];

  /** 向后兼容 */
  onComplete: ((x: number, y: number, width: number, height: number) => void) | null = null;

  constructor(opts?: ToolOptions<RectConfig>) {
    this._shapeLayer = opts?.shapeLayer;
    this._shapeConfig = opts?.shapeConfig;
  }

  /** 始终返回 false，此工具无需持续活跃状态 */
  isActive(): boolean {
    return false;
  }

  /**
   * 动态配置工具参数。
   * 支持的配置项：width（宽度）、height（高度）、anchor（锚点类型）
   */
  setConfig(config: ToolConfig): void {
    if (config.width != null) this.width = config.width as number;
    if (config.height != null) this.height = config.height as number;
    if (config.anchor != null) this.anchor = config.anchor as AnchorType;
  }

  /** 鼠标按下事件，仅响应左键，根据锚点计算原点后放置预设尺寸的矩形 */
  onMouseDown(ctx: ToolContext): void {
    if ((ctx.event.evt as MouseEvent).button !== 0) return;
    const p = ctx.event.worldPos;
    const { x, y } = this._calcOrigin(p.x, p.y);
    if (this._shapeLayer) {
      const extra = this._shapeConfig?.() ?? {};
      this._shapeLayer.add(new Rect({ x, y, width: this.width, height: this.height, ...extra }));
    }
    this.onComplete?.(x, y, this.width, this.height);
    ctx.requestRender();
  }

  /** 鼠标移动事件（单击放置工具，无需处理） */
  onMouseMove(): void {}
  /** 鼠标抬起事件（单击放置工具，无需处理） */
  onMouseUp(): void {}
  /** 取消操作（单击放置工具，无需处理） */
  cancel(): void {}

  private _calcOrigin(clickX: number, clickY: number): { x: number; y: number } {
    switch (this.anchor) {
      case 'center':
        return { x: clickX - this.width / 2, y: clickY - this.height / 2 };
      case 'tl':
        return { x: clickX, y: clickY };
      case 'tr':
        return { x: clickX - this.width, y: clickY };
      case 'bl':
        return { x: clickX, y: clickY - this.height };
      case 'br':
        return { x: clickX - this.width, y: clickY - this.height };
    }
  }
}
