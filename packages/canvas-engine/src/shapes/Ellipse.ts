import { Shape } from './Shape';
import type {
  EllipseConfig,
  IRect,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
  Vector2d,
} from '../types';

/**
 * Ellipse — 椭圆
 *
 * 以 (x, y) 为中心，radiusX / radiusY 为半轴。
 */
export class Ellipse extends Shape<EllipseConfig> {
  private _radiusX: number;
  private _radiusY: number;

  /** 创建椭圆，需传入 radiusX 和 radiusY */
  constructor(config: EllipseConfig) {
    super(config);
    this._radiusX = config.radiusX;
    this._radiusY = config.radiusY;
  }

  /** 获取或设置水平半轴长度（px） */
  radiusX(): number;
  radiusX(val: number): this;
  radiusX(val?: number): number | this {
    if (val === undefined) return this._radiusX;
    this._radiusX = val;
    return this;
  }

  /** 获取或设置垂直半轴长度（px） */
  radiusY(): number;
  radiusY(val: number): this;
  radiusY(val?: number): number | this {
    if (val === undefined) return this._radiusY;
    this._radiusY = val;
    return this;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    ctx.ellipse(0, 0, this._radiusX, this._radiusY, 0, 0, Math.PI * 2);
    ctx.closePath();
    this.fillStroke(ctx);
  }

  /** 获取椭圆在世界坐标系下的轴对齐包围盒（考虑缩放） */
  getClientRect(): IRect {
    const absPos = this.getAbsolutePosition();
    const rx = this._radiusX * Math.abs(this.scaleX());
    const ry = this._radiusY * Math.abs(this.scaleY());
    return {
      x: absPos.x - rx,
      y: absPos.y - ry,
      width: rx * 2,
      height: ry * 2,
    };
  }

  /** 获取椭圆的缩放策略（8 个 handle：4 边中点 + 4 角点） */
  getResizeStrategy(): ResizeStrategy {
    return ELLIPSE_RESIZE_STRATEGY;
  }

  /** 序列化为 JSON 对象，包含 radiusX、radiusY */
  toJSON(): Record<string, any> {
    return { ...super.toJSON(), radiusX: this._radiusX, radiusY: this._radiusY };
  }

  get className(): string {
    return 'Ellipse';
  }
}

const ELLIPSE_RESIZE_STRATEGY: ResizeStrategy = {
  getHandles(shape: any): ResizeHandleInfo[] {
    const absPos = shape.getAbsolutePosition();
    const rx = shape._radiusX ?? 0;
    const ry = shape._radiusY ?? 0;
    return [
      { pos: 'tc', x: absPos.x, y: absPos.y - ry },
      { pos: 'mr', x: absPos.x + rx, y: absPos.y },
      { pos: 'bc', x: absPos.x, y: absPos.y + ry },
      { pos: 'ml', x: absPos.x - rx, y: absPos.y },
      { pos: 'tr', x: absPos.x + rx, y: absPos.y - ry },
      { pos: 'br', x: absPos.x + rx, y: absPos.y + ry },
      { pos: 'bl', x: absPos.x - rx, y: absPos.y + ry },
      { pos: 'tl', x: absPos.x - rx, y: absPos.y - ry },
    ];
  },

  createSnapshot(shape: any): ResizeSnapshot {
    return {
      x: shape.x(),
      y: shape.y(),
      width: 0,
      height: 0,
      radius: 0,
      radiusX: shape._radiusX ?? 0,
      radiusY: shape._radiusY ?? 0,
      fontSize: 0,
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
    let newRX = snap.radiusX;
    let newRY = snap.radiusY;
    if (handle.includes('r')) newRX = Math.max(2, snap.radiusX + dx);
    else if (handle.includes('l')) newRX = Math.max(2, snap.radiusX - dx);
    if (handle.includes('b')) newRY = Math.max(2, snap.radiusY + dy);
    else if (handle.includes('t')) newRY = Math.max(2, snap.radiusY - dy);
    shape._radiusX = newRX;
    shape._radiusY = newRY;
  },
};
