import { Shape } from './Shape';
import { computeAABB } from '../utils/Geometry';
import type {
  LineConfig,
  IRect,
  Vector2d,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
} from '../types';

/**
 * Line — 线段 / 折线
 *
 * 由 N 个点定义的折线，始终不闭合（区别于 Polygon）。
 * 支持 strokeLine(ctx) 在 _sceneFunc 中调用。
 */
export class Line extends Shape<LineConfig> {
  private _points: Vector2d[];

  /** 创建折线，支持传入 points 数组 */
  constructor(config: LineConfig) {
    super(config);
    this._points = config.points ?? [];
  }

  /** 获取或设置折线的所有顶点 */
  override points(): Vector2d[];
  override points(val: Vector2d[]): this;
  override points(val?: Vector2d[]): Vector2d[] | this {
    if (val === undefined) return this._points;
    this._points = val;
    return this;
  }

  /** 获取指定索引的顶点 */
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

  protected _sceneFunc(ctx: CanvasRenderingContext2D): void {
    const pts = this._points;
    if (pts.length < 2) return;

    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
    }
    // Line 只 stroke，不 fill
    if (this.stroke()) ctx.stroke();
  }

  /** 线段的命中渲染：用粗矩形路径模拟线条宽度 */
  protected _hitFunc(ctx: CanvasRenderingContext2D): void {
    const pts = this._points;
    if (pts.length < 2) return;

    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
    }
    ctx.strokeStyle = this.colorKey;
    ctx.lineWidth = Math.max(this.strokeWidth(), 10); // 最小 10px 命中宽度（左右各扩 3px）
    ctx.stroke();
  }

  /** 获取折线在世界坐标系下的轴对齐包围盒（基于顶点计算） */
  /**
   * 获取折线在世界坐标系下的轴对齐包围盒。
   *
   * 顶点是**父级局部坐标**，要过一遍绝对变换才是世界系 —— 与 Polygon 同一口径，
   * 否则组合被拖走后包围盒和类名角标都停在原地。
   */
  getClientRect(): IRect {
    if (this._points.length === 0) {
      const p = this.getAbsolutePosition();
      return { x: p.x, y: p.y, width: 0, height: 0 };
    }
    const m = this.getAbsoluteTransform();
    return computeAABB(this._points.map(p => m.transformPoint(p.x, p.y)));
  }

  /** 获取折线的缩放策略（每个顶点一个拖拽 handle） */
  getResizeStrategy(): ResizeStrategy {
    return LINE_RESIZE_STRATEGY;
  }

  /** 序列化为 JSON 对象，包含 points */
  toJSON(): Record<string, any> {
    return { ...super.toJSON(), points: this._points.map(p => ({ x: p.x, y: p.y })) };
  }

  get className(): string {
    return 'Line';
  }
}

const LINE_RESIZE_STRATEGY: ResizeStrategy = {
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
