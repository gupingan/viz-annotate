import type { CursorContext } from './CursorManager';

/**
 * 辅助十字线配置（贯穿视口的辅助线，非光标样式）
 */
export interface AuxiliaryConfig {
  /** 启用十字线的光标上下文，默认 ['idle', 'drawing'] */
  contexts?: CursorContext[];
  /** 线条颜色 */
  color?: string;
  /** 线条宽度 */
  lineWidth?: number;
  /** 线条样式 */
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  /** 交叉点中心内边距（世界坐标，0 = 直接交叉），默认 0 */
  gap?: number;
  /** 是否启用 */
  enabled?: boolean;
}

/** 默认辅助十字线配置 */
export const DEFAULT_AUXILIARY: Required<AuxiliaryConfig> = {
  contexts: ['idle', 'drawing'],
  color: 'rgba(250,204,21,0.9)', // yellow-400 @ 90%
  lineWidth: 1.0,
  lineStyle: 'dashed',
  gap: 0,
  enabled: false,
};

/**
 * Auxiliary — 辅助十字线（贯穿视口）
 *
 * 根据当前 CursorContext 决定是否显示，绘制四段线段（中心可留 gap）。
 * 与 CSS crosshair 光标不同：这里是几何辅助线，不是光标样式。
 */
export class Auxiliary {
  private _config: Required<AuxiliaryConfig>;

  /**
   * 创建辅助十字线实例
   * @param config 可选配置，未提供的字段使用 {@link DEFAULT_AUXILIARY} 的默认值
   */
  constructor(config?: AuxiliaryConfig) {
    this._config = { ...DEFAULT_AUXILIARY, ...config };
  }

  /**
   * 获取当前配置（只读副本）
   * @returns 完整配置对象的浅拷贝
   */
  getConfig(): Readonly<Required<AuxiliaryConfig>> {
    return { ...this._config };
  }

  /**
   * 更新配置（部分更新，未提供的字段保持不变）
   * @param config 要更新的配置字段
   */
  setConfig(config: Partial<AuxiliaryConfig>): void {
    Object.assign(this._config, config);
  }

  /**
   * 根据当前上下文判断是否应显示十字线
   * @param context 当前光标上下文
   * @returns true 表示应显示十字线
   */
  shouldShow(context: CursorContext): boolean {
    if (!this._config.enabled) return false;
    return this._config.contexts.includes(context);
  }

  /**
   * 绘制贯穿视口的十字线（中心可留 gap）
   * @param ctx Canvas 2D context（世界坐标系）
   * @param worldPos 鼠标世界坐标
   * @param viewportRect 视口世界坐标范围 { x, y, width, height }
   * @param scale 视口缩放比（用于补偿线宽和虚线，使其屏幕像素恒定）
   */
  draw(
    ctx: CanvasRenderingContext2D,
    worldPos: { x: number; y: number },
    viewportRect: { x: number; y: number; width: number; height: number },
    scale: number = 1,
  ): void {
    const { color, lineWidth, lineStyle, gap } = this._config;
    const { x: vx, y: vy, width: vw, height: vh } = viewportRect;
    const { x: mx, y: my } = worldPos;
    const s = scale || 1;

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth / s;

    // lineStyle → setLineDash（除以 scale 保持屏幕像素恒定）
    if (lineStyle === 'dashed') {
      ctx.setLineDash([6 / s, 4 / s]);
    } else if (lineStyle === 'dotted') {
      ctx.setLineDash([2 / s, 3 / s]);
    } else {
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    const g = gap / s; // 补偿缩放，屏幕像素恒定
    if (g <= 0) {
      // 无间距：两条完整贯穿线
      ctx.moveTo(vx, my);
      ctx.lineTo(vx + vw, my);
      ctx.moveTo(mx, vy);
      ctx.lineTo(mx, vy + vh);
    } else {
      // 有间距：四段线段，中心留 g
      ctx.moveTo(vx, my);
      ctx.lineTo(mx - g, my);
      ctx.moveTo(mx + g, my);
      ctx.lineTo(vx + vw, my);
      ctx.moveTo(mx, vy);
      ctx.lineTo(mx, my - g);
      ctx.moveTo(mx, my + g);
      ctx.lineTo(mx, vy + vh);
    }
    ctx.stroke();

    ctx.restore();
  }
}
