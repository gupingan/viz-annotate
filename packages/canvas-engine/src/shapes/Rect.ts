import { Shape } from './Shape';
import type { RectConfig, IRect } from '../types';

/**
 * Rect — 矩形
 *
 * 支持圆角矩形（cornerRadius）。
 * 坐标系：(x, y) 为左上角，width/height 向右下延伸。
 */
export class Rect extends Shape<RectConfig> {
  private _width: number;
  private _height: number;
  private _cornerRadius: number;

  /** 创建矩形，需传入 width、height 及可选的 cornerRadius */
  constructor(config: RectConfig) {
    super(config);
    this._width = config.width;
    this._height = config.height;
    this._cornerRadius = config.cornerRadius ?? 0;
  }

  /** 获取或设置矩形宽度（px） */
  width(): number;
  width(val: number): this;
  width(val?: number): number | this {
    if (val === undefined) return this._width;
    this._width = val;
    return this;
  }

  /** 获取或设置矩形高度（px） */
  height(): number;
  height(val: number): this;
  height(val?: number): number | this {
    if (val === undefined) return this._height;
    this._height = val;
    return this;
  }

  /** 获取或设置圆角半径（px），0 表示直角 */
  cornerRadius(): number;
  cornerRadius(val: number): this;
  cornerRadius(val?: number): number | this {
    if (val === undefined) return this._cornerRadius;
    this._cornerRadius = val;
    return this;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    const w = this._width;
    const h = this._height;
    const r = this._cornerRadius;

    ctx.beginPath();
    if (r > 0) {
      const cr = Math.min(r, w / 2, h / 2);
      ctx.moveTo(cr, 0);
      ctx.lineTo(w - cr, 0);
      ctx.arcTo(w, 0, w, cr, cr);
      ctx.lineTo(w, h - cr);
      ctx.arcTo(w, h, w - cr, h, cr);
      ctx.lineTo(cr, h);
      ctx.arcTo(0, h, 0, h - cr, cr);
      ctx.lineTo(0, cr);
      ctx.arcTo(0, 0, cr, 0, cr);
    } else {
      ctx.rect(0, 0, w, h);
    }
    ctx.closePath();
    this.fillStroke(ctx);
  }

  /** 获取矩形在世界坐标系下的轴对齐包围盒（考虑缩放） */
  getClientRect(): IRect {
    const absPos = this.getAbsolutePosition();
    return {
      x: absPos.x,
      y: absPos.y,
      width: this._width * Math.abs(this.scaleX()),
      height: this._height * Math.abs(this.scaleY()),
    };
  }

  /** 序列化为 JSON 对象，包含 width、height、cornerRadius */
  toJSON(): Record<string, any> {
    return {
      ...super.toJSON(),
      width: this._width,
      height: this._height,
      cornerRadius: this._cornerRadius || undefined,
    };
  }

  get className(): string {
    return 'Rect';
  }
}
