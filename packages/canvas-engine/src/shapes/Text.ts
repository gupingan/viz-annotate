import { Shape } from './Shape';
import type {
  TextConfig,
  IRect,
  Vector2d,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
} from '../types';

/**
 * Text — 文本形状
 *
 * 以 (x, y) 为文字左上角绘制文本。
 * - AABB 紧贴文字内容（含 padding）
 * - 命中区域覆盖整个文字包围盒
 * - 支持 resize（通过 font-size 缩放）
 * - 位置 = 文字左上角
 */
export class Text extends Shape<TextConfig> {
  private _text: string;
  private _fontSize: number;
  private _fontFamily: string;
  private _padding: number;

  // 缓存（在 _sceneFunc 中由 ctx.measureText 测量后写入）
  private _measuredW = 0;
  private _measuredH = 0;

  /** 创建文本形状，需传入 text，可选 fontSize、fontFamily、padding */
  constructor(config: TextConfig) {
    super(config);
    this._text = config.text ?? '';
    this._fontSize = config.fontSize ?? 14;
    this._fontFamily = config.fontFamily ?? 'system-ui, sans-serif';
    this._padding = config.padding ?? 8;
  }

  // ---------------------------------------------------------------------------
  // 属性访问器
  // ---------------------------------------------------------------------------

  /** 获取或设置文本内容 */
  text(): string;
  text(val: string): this;
  text(val?: string): string | this {
    if (val === undefined) return this._text;
    this._text = val;
    return this;
  }

  /** 获取或设置字体大小（px） */
  fontSize(): number;
  fontSize(val: number): this;
  fontSize(val?: number): number | this {
    if (val === undefined) return this._fontSize;
    this._fontSize = val;
    return this;
  }

  /** 获取或设置字体族（CSS font-family 字符串） */
  fontFamily(): string;
  fontFamily(val: string): this;
  fontFamily(val?: string): string | this {
    if (val === undefined) return this._fontFamily;
    this._fontFamily = val;
    return this;
  }

  /** 获取或设置文字内边距（px） */
  padding(): number;
  padding(val: number): this;
  padding(val?: number): number | this {
    if (val === undefined) return this._padding;
    this._padding = val;
    return this;
  }

  /** 获取缓存的文字宽度（需在首次渲染后才有值） */
  getMeasuredWidth(): number {
    return this._measuredW;
  }

  /** 获取缓存的文字高度 */
  getMeasuredHeight(): number {
    return this._measuredH;
  }

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    if (!this._text) return;

    ctx.font = `${this._fontSize}px ${this._fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = this.fill() || '#ffffff';
    ctx.fillText(this._text, this._padding, this._padding);

    // 测量并缓存（使用 actualBoundingBox 精确计算文字高度）
    const m = ctx.measureText(this._text);
    this._measuredW = m.width;
    this._measuredH =
      (m.actualBoundingBoxAscent ?? this._fontSize * 0.8) +
      (m.actualBoundingBoxDescent ?? this._fontSize * 0.2);
  }

  protected _hitFunc(ctx: CanvasRenderingContext2D): void {
    // 整个文字包围盒都是命中区域
    const w = this._measuredW + this._padding * 2;
    const h = this._measuredH + this._padding * 2;
    ctx.fillStyle = this.colorKey;
    ctx.fillRect(0, 0, w, h);
  }

  // ---------------------------------------------------------------------------
  // 几何
  // ---------------------------------------------------------------------------

  /** 获取文本在世界坐标系下的轴对齐包围盒（含 padding） */
  getClientRect(): IRect {
    const absPos = this.getAbsolutePosition();
    const w = this._measuredW + this._padding * 2;
    const h = this._measuredH + this._padding * 2;
    return { x: absPos.x, y: absPos.y, width: w, height: h };
  }

  /** 获取文本的缩放策略（通过调整 fontSize 实现缩放） */
  getResizeStrategy(): ResizeStrategy {
    return TEXT_RESIZE_STRATEGY;
  }

  /** 序列化为 JSON 对象，包含 text、fontSize、fontFamily、padding */
  toJSON(): Record<string, any> {
    return {
      ...super.toJSON(),
      text: this._text,
      fontSize: this._fontSize,
      fontFamily: this._fontFamily,
      padding: this._padding !== 8 ? this._padding : undefined,
    };
  }

  get className(): string {
    return 'Text';
  }
}

const TEXT_RESIZE_STRATEGY: ResizeStrategy = {
  getHandles(shape: any): ResizeHandleInfo[] {
    const x = shape.x();
    const y = shape.y();
    const w = (shape._measuredW ?? 0) + (shape._padding ?? 8) * 2;
    const h = (shape._measuredH ?? 14) + (shape._padding ?? 8) * 2;
    const all: ResizeHandleInfo[] = [
      { pos: 'tl', x, y },
      { pos: 'tr', x: x + w, y },
      { pos: 'br', x: x + w, y: y + h },
      { pos: 'bl', x, y: y + h },
    ];
    const filter: string[] | undefined = shape._handleNames;
    return filter ? all.filter((h: any) => filter.includes(h.pos)) : all;
  },

  createSnapshot(shape: any): ResizeSnapshot {
    return {
      x: shape.x(),
      y: shape.y(),
      width: (shape._measuredW ?? 0) + (shape._padding ?? 8) * 2,
      height: (shape._measuredH ?? shape._fontSize ?? 14) + (shape._padding ?? 8) * 2,
      radius: 0,
      radiusX: 0,
      radiusY: 0,
      fontSize: shape._fontSize ?? 14,
      points: [],
    };
  },

  applyResize(
    shape: any,
    handle: HandlePosition,
    startMouse: Vector2d,
    currentMouse: Vector2d,
    snap: ResizeSnapshot,
  ): void {
    const dx = currentMouse.x - startMouse.x;
    const dy = currentMouse.y - startMouse.y;
    let sizeDelta = dy;
    if (handle.includes('t')) sizeDelta = -dy;
    const targetH = Math.max(8, Math.min(200, snap.fontSize + sizeDelta));
    const scale = targetH / snap.fontSize;
    shape._fontSize = Math.round(snap.fontSize * scale);
    const newW = snap.width * scale || snap.width;
    const newH = snap.height * scale || snap.height;
    if (handle.includes('l')) shape.x(snap.x + snap.width - newW);
    if (handle.includes('t')) shape.y(snap.y + snap.height - newH);
  },
};
