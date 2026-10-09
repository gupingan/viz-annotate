import { Shape } from './Shape';
import { computeAABB } from '../utils/Geometry';
import type {
  PolygonConfig,
  IRect,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
  Vector2d,
} from '../types';

/**
 * Polygon — 多边形
 *
 * 由 N 个顶点组成的多边形，支持闭合/开放。
 * 共用于：PolygonTool / OBBTool / FixedOBBTool / LineOBBTool。
 */
export class Polygon extends Shape<PolygonConfig> {
  private _points: Vector2d[];
  private _closed: boolean;

  /** 创建多边形，支持传入 points 和 closed 配置 */
  constructor(config: PolygonConfig) {
    super(config);
    this._points = config.points ?? [];
    this._closed = config.closed ?? true;
  }

  /** 获取或设置多边形的所有顶点 */
  points(): Vector2d[];
  points(val: Vector2d[]): this;
  points(val?: Vector2d[]): Vector2d[] | this {
    if (val === undefined) return this._points;
    this._points = val;
    return this;
  }

  /** 获取或设置多边形是否闭合（默认 true） */
  closed(): boolean;
  closed(val: boolean): this;
  closed(val?: boolean): boolean | this {
    if (val === undefined) return this._closed;
    this._closed = val;
    return this;
  }

  /** 获取指定索引的顶点（可变引用，用于拖拽） */
  pointAt(index: number): Vector2d | undefined {
    return this._points[index];
  }

  /** 设置指定索引的顶点位置 */
  setPointAt(index: number, x: number, y: number): this {
    const p = this._points[index];
    if (p) {
      p.x = x;
      p.y = y;
    }
    return this;
  }

  /** 在指定索引处插入顶点 */
  insertPoint(index: number, x: number, y: number): this {
    this._points.splice(index, 0, { x, y });
    return this;
  }

  /** 删除指定索引的顶点 */
  removePoint(index: number): this {
    this._points.splice(index, 1);
    return this;
  }

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    const pts = this._points;
    if (pts.length < 2) return;

    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
    }
    if (this._closed) ctx.closePath();
    this.fillStroke(ctx);
  }

  /**
   * 获取多边形在世界坐标系下的轴对齐包围盒（基于顶点计算）。
   *
   * 顶点是**父级局部坐标**，要过一遍绝对变换才是世界系 —— 组合被拖走后不换算，
   * 包围盒、类名角标、框选都会停在组移动前的位置。
   */
  getClientRect(): IRect {
    if (this._points.length === 0) {
      const p = this.getAbsolutePosition();
      return { x: p.x, y: p.y, width: 0, height: 0 };
    }
    const m = this.getAbsoluteTransform();
    return computeAABB(this._points.map(p => m.transformPoint(p.x, p.y)));
  }

  /** 获取多边形的缩放策略（每个顶点一个拖拽 handle） */
  getResizeStrategy(): ResizeStrategy {
    return POLYGON_RESIZE_STRATEGY;
  }

  /** 序列化为 JSON 对象，包含 points 和 closed */
  toJSON(): Record<string, any> {
    return {
      ...super.toJSON(),
      points: this._points.map(p => ({ x: p.x, y: p.y })),
      closed: this._closed,
    };
  }

  get className(): string {
    return 'Polygon';
  }
}

const POLYGON_RESIZE_STRATEGY: ResizeStrategy = {
  getHandles(shape: any): ResizeHandleInfo[] {
    // 世界坐标：getHoveredHandle 拿它和鼠标世界坐标比，写回顶点才用 points()
    return shape.worldPoints().map((p: { x: number; y: number }, i: number) => ({
      pos: `p${i}` as HandlePosition,
      x: p.x,
      y: p.y,
    }));
  },

  createSnapshot(shape: any): ResizeSnapshot {
    return {
      x: shape.x(),
      y: shape.y(),
      width: 0,
      height: 0,
      radius: 0,
      radiusX: 0,
      radiusY: 0,
      fontSize: 0,
      points: (shape._points ?? []).map((p: any) => ({ x: p.x, y: p.y })),
    };
  },

  applyResize(
    shape: any,
    handle: HandlePosition,
    startMouse: Vector2d,
    currentMouse: Vector2d,
    snap: ResizeSnapshot,
  ): void {
    const idx = parseInt(handle.substring(1), 10);
    if (isNaN(idx) || idx < 0 || idx >= snap.points.length) return;
    const dx = currentMouse.x - startMouse.x;
    const dy = currentMouse.y - startMouse.y;
    const points = shape._points;
    if (!points || !points[idx]) return;
    points[idx].x = snap.points[idx]!.x + dx;
    points[idx].y = snap.points[idx]!.y + dy;
  },
};
