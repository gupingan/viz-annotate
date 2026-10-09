import { Circle } from './Circle';
import type { NumberBadgeConfig, IRect } from '../types';

/**
 * NumberBadge — 序号标记（圆形背景 + 居中数字）。
 *
 * 继承 Circle，在圆形填充之上绘制居中数字。
 * 常用于标注场景中的序号标记。
 */
export class NumberBadge extends Circle {
  /** 只保留右下角一个缩放锚点 */
  _handleNames = ['br'];

  private _number: number;
  private _textColor: string;
  private _fontSize: number;
  /** 用户设定的初始半径（不随自适应膨胀变化，用于计算字体大小） */
  private _configuredRadius: number;
  /** 上一帧自动撑大后的半径，用于区分「用户拖动」vs「自动撑大」 */
  private _lastAutoRadius = 0;

  /** 创建序号标记，需传入 number 和 radius，可选 textColor、fontSize */
  constructor(config: NumberBadgeConfig) {
    super(config);
    this._number = config.number;
    this._textColor = config.textColor ?? '#ffffff';
    this._fontSize = config.fontSize ?? 0;
    this._configuredRadius = config.radius;
  }

  /** 获取或设置序号数字 */
  number(): number;
  number(val: number): this;
  number(val?: number): number | this {
    if (val === undefined) return this._number;
    this._number = val;
    return this;
  }

  /** 获取或设置数字颜色（CSS 颜色值） */
  textColor(): string;
  textColor(val: string): this;
  textColor(val?: string): string | this {
    if (val === undefined) return this._textColor;
    this._textColor = val;
    return this;
  }

  /** 获取或设置字体大小（px），0 表示自动根据半径计算 */
  fontSize(): number;
  fontSize(val: number): this;
  fontSize(val?: number): number | this {
    if (val === undefined) return this._fontSize;
    this._fontSize = val;
    return this;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    const liveRadius = this.radius();

    // _radius 被外部写入（如 handle 拖动）且不是上一帧自动撑大的值 → 同步用户意图
    if (Math.abs(liveRadius - this._lastAutoRadius) > 1) {
      this._configuredRadius = liveRadius;
    }

    const configured = this._configuredRadius;
    const fs = this._fontSize > 0 ? this._fontSize : Math.max(8, Math.round(configured * 0.85));

    // 测量文字，自动撑大半径以容纳多位数字
    ctx.font = `bold ${fs}px system-ui, sans-serif`;
    const tw = ctx.measureText(String(this._number)).width;
    const padding = fs * 0.4;
    const needed = tw / 2 + padding;
    const r = Math.max(configured, needed);

    // 圆形背景
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.closePath();
    this.fillStroke(ctx);

    // 居中数字
    ctx.fillStyle = this._textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(this._number), 0, 1);

    // 记录自动撑大后的半径，下一帧用于区分用户拖动
    this._lastAutoRadius = r;
    if (r !== liveRadius) {
      this.radius(r);
    }
  }

  /** 序列化为 JSON 对象，包含 number、textColor、fontSize */
  toJSON(): Record<string, any> {
    return {
      ...super.toJSON(),
      number: this._number,
      textColor: this._textColor !== '#ffffff' ? this._textColor : undefined,
      fontSize: this._fontSize || undefined,
    };
  }

  get className(): string {
    return 'NumberBadge';
  }
}
