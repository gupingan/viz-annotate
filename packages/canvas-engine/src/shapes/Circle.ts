import { Shape } from './Shape';
import { Vector2 } from '../math/Vector2';
import type {
  CircleConfig,
  IRect,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
  Vector2d,
} from '../types';

/**
 * Circle — 圆形
 *
 * 以 (x, y) 为圆心，radius 为半径。
 * 绘制以原点为中心（不偏移 width/2）。
 */
export class Circle extends Shape<CircleConfig> {
  private _radius: number;

  /** 创建圆形，需传入 radius */
  constructor(config: CircleConfig) {
    super(config);
    this._radius = config.radius;
  }

  /** 获取或设置圆的半径（px） */
  radius(): number;
  radius(val: number): this;
  radius(val?: number): number | this {
    if (val === undefined) return this._radius;
    this._radius = val;
    return this;
  }

  /** 获取圆形的缩放策略（8 个 handle：4 边中点 + 4 角点） */
  getResizeStrategy(): ResizeStrategy {
    return CIRCLE_RESIZE_STRATEGY;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    ctx.arc(0, 0, this._radius, 0, Math.PI * 2);
    ctx.closePath();
    this.fillStroke(ctx);
  }

  /** 获取圆形在世界坐标系下的轴对齐包围盒（考虑缩放） */
  getClientRect(): IRect {
    const absPos = this.getAbsolutePosition();
    const r = this._radius * Math.max(Math.abs(this.scaleX()), Math.abs(this.scaleY()));
    return {
      x: absPos.x - r,
      y: absPos.y - r,
      width: r * 2,
      height: r * 2,
    };
  }

  /** 序列化为 JSON 对象，包含 radius */
  toJSON(): Record<string, any> {
    return { ...super.toJSON(), radius: this._radius };
  }

  get className(): string {
    return 'Circle';
  }
}

// ---------------------------------------------------------------------------
// Circle resize 策略（8 handle：4 边中点 + 4 角点，角点 dist/√2）
// ---------------------------------------------------------------------------

const CIRCLE_RESIZE_STRATEGY: ResizeStrategy = {
  getHandles(shape: any): ResizeHandleInfo[] {
    const absPos = shape.getAbsolutePosition();
    const r = shape._radius ?? 0;
    const all: ResizeHandleInfo[] = [
      { pos: 'tc', x: absPos.x, y: absPos.y - r },
      { pos: 'mr', x: absPos.x + r, y: absPos.y },
      { pos: 'bc', x: absPos.x, y: absPos.y + r },
      { pos: 'ml', x: absPos.x - r, y: absPos.y },
      { pos: 'tr', x: absPos.x + r, y: absPos.y - r },
      { pos: 'br', x: absPos.x + r, y: absPos.y + r },
      { pos: 'bl', x: absPos.x - r, y: absPos.y + r },
      { pos: 'tl', x: absPos.x - r, y: absPos.y - r },
    ];
    const filter: string[] | undefined = shape._handleNames;
    return filter ? all.filter(h => filter.includes(h.pos)) : all;
  },

  createSnapshot(shape: any): ResizeSnapshot {
    return {
      x: shape.x(),
      y: shape.y(),
      width: 0,
      height: 0,
      radius: shape._radius ?? 0,
      radiusX: 0,
      radiusY: 0,
      fontSize: 0,
      points: [],
    };
  },

  applyResize(
    shape: any,
    handle: HandlePosition,
    _startMouse: Vector2d,
    currentMouse: Vector2d,
    snap: ResizeSnapshot,
  ): void {
    const dist = Vector2.from(currentMouse).distanceTo(Vector2.from(snap));
    if (dist < 0.01) return;
    const isCorner = ['tr', 'br', 'bl', 'tl'].includes(handle);
    shape._radius = Math.max(2, isCorner ? dist / Math.SQRT2 : dist);
  },
};
