import { LABEL_MIN_FONT_SIZE, Shape } from './Shape';
import type { PointConfig, IRect } from '../types';

/**
 * Point — 点标记
 *
 * 以 (x, y) 为中心绘制一个小圆点。
 * 支持三种可见性状态（用于姿态关键点标注）：
 * - visibility=0：隐藏（空心圆环，同色描边，无填充）
 * - visibility=1：遮挡（半透明实心圆）
 * - visibility=2：可见（实心圆 + 白色描边，默认）
 */
/** 标记类角标的放大上限：角标最多是圆点直径的两倍，圆点缩小时角标同步缩 */
const MARKER_LABEL_SCALE = 2;

export class Point extends Shape<PointConfig> {
  private _radius: number;
  private _visibility: 0 | 1 | 2;

  constructor(config: PointConfig) {
    super(config);
    this._radius = config.radius ?? 5;
    this._visibility = config.visibility ?? 2;
  }

  radius(): number;
  radius(val: number): this;
  radius(val?: number): number | this {
    if (val === undefined) return this._radius;
    this._radius = val;
    return this;
  }

  visibility(): 0 | 1 | 2;
  visibility(val: 0 | 1 | 2): this;
  visibility(val?: 0 | 1 | 2): (0 | 1 | 2) | this {
    if (val === undefined) return this._visibility;
    this._visibility = val;
    return this;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    ctx.arc(0, 0, this._radius, 0, Math.PI * 2);
    ctx.closePath();

    // 取 fill/stroke，空字符串时用默认色
    const fill = this.fill() || '#888888';
    const stroke = this.stroke() || fill;

    if (this._visibility === 0) {
      // 隐藏：空心虚线圆环（与其他状态相同半径）
      ctx.fillStyle = 'transparent';
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    } else if (this._visibility === 1) {
      // 遮挡：半透明实心圆 + 虚线描边
      ctx.fillStyle = fill;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = stroke;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    } else {
      // 可见：实心圆 + 白色描边
      this.fillStroke(ctx);
    }
  }

  /** 命中区域比视觉大 2px，方便点选（不受 visibility 影响） */
  protected _hitFunc(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    ctx.arc(0, 0, this._radius + 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = this.colorKey;
    ctx.fill();
  }

  getClientRect(): IRect {
    const absPos = this.getAbsolutePosition();
    const r = this._radius;
    return { x: absPos.x - r, y: absPos.y - r, width: r * 2, height: r * 2 };
  }

  /**
   * 圆点是固定半径的记号，不是贴着对象描的轮廓 —— 它的包围盒只有 2r 世界像素，
   * 不代表标注对象的大小。按它收缩会让点的类名角标常年小一号、稍一缩小就整个消失。
   * 所以点的角标不看圆点大小，只在圆点自己小到快看不见时才跟着收。
   */
  protected _labelSize(screenW: number, screenH: number, base: number): number {
    const fs = Math.min(base, MARKER_LABEL_SCALE * Math.max(screenW, screenH));
    return fs < LABEL_MIN_FONT_SIZE ? 0 : fs;
  }

  toJSON(): Record<string, any> {
    return {
      ...super.toJSON(),
      radius: this._radius !== 5 ? this._radius : undefined,
      visibility: this._visibility !== 2 ? this._visibility : undefined,
    };
  }

  get className(): string {
    return 'Point';
  }
}
