import { Polygon } from './Polygon';
import { Vector2 } from '../math/Vector2';
import type {
  PolygonConfig,
  ResizeStrategy,
  ResizeHandleInfo,
  ResizeSnapshot,
  HandlePosition,
  HandleCursorDir,
  Vector2d,
} from '../types';

/**
 * OBB — 有向包围盒（旋转矩形）
 *
 * 继承 Polygon，4 个顶点表示旋转矩形的角点。
 * className 为 'OBB'，通过 getResizeStrategy() 区分行为：
 * - 顶点拖拽：约束矩形变形（对角固定，邻角沿边滑动）
 * - 支持旋转 handle
 */
export class OBB extends Polygon {
  /** 创建有向包围盒，需传入 4 个顶点的 points，自动设置 closed=true */
  constructor(config: PolygonConfig) {
    super({ ...config, closed: true });
  }

  /** 获取 OBB 的缩放策略（约束矩形变形，对角固定，邻角沿边滑动） */
  getResizeStrategy(): ResizeStrategy {
    return OBB_RESIZE_STRATEGY;
  }

  get className(): string {
    return 'OBB';
  }
}

/** 8 向光标方向，按屏幕角度升序（y 轴向下，0 = 东） */
const CURSOR_DIRS: HandleCursorDir[] = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];

/** 一个光标方向占的屏幕角度 */
const DIR_STEP = Math.PI / 4;

/**
 * 按形状朝向派生四个角的光标方向。
 *
 * 拖角点就是沿该角两条边缩放，双箭头光标的轴线正是外角平分线，
 * 所以角 i 的方向 = 朝向 + 45° + i × 90°。先把朝向量化成一个 45° 步进再派生，
 * 四个角才必然两两同轴、互相垂直；逐角各算各的再取整，会在分界角度上错开 45°。
 * @param angle 首边的屏幕坐标弧度角（y 轴向下，正角顺时针）
 * @param n 角点数（OBB 恒为 4）
 * @returns 与角点一一对应的方向数组
 */
function cornerDirs(angle: number, n: number): HandleCursorDir[] {
  const base = Math.round(angle / DIR_STEP);
  return Array.from({ length: n }, (_, i) => CURSOR_DIRS[(((base + 1 + i * 2) % 8) + 8) % 8]!);
}

const OBB_RESIZE_STRATEGY: ResizeStrategy = {
  getHandles(shape: any): ResizeHandleInfo[] {
    // 世界坐标：位置要和鼠标比，朝向要定光标方向（屏幕无旋转，世界角 = 屏幕角）
    const points = shape.worldPoints();
    // 朝向取首边 p0→p1，与 applyResize 的局部坐标轴约定一致
    const angle =
      points.length >= 2 ? Math.atan2(points[1]!.y - points[0]!.y, points[1]!.x - points[0]!.x) : 0;
    const dirs = cornerDirs(angle, points.length);
    return points.map((p: { x: number; y: number }, i: number) => ({
      pos: `p${i}` as HandlePosition,
      x: p.x,
      y: p.y,
      dir: dirs[i],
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
    const di = parseInt(handle.substring(1), 10);
    if (isNaN(di) || di < 0 || di >= 4 || snap.points.length !== 4) return;
    const points = shape._points;
    if (!points) return;

    const dx = currentMouse.x - startMouse.x;
    const dy = currentMouse.y - startMouse.y;
    const a1i = (di + 1) % 4;
    const oi = (di + 2) % 4;
    const a2i = (di + 3) % 4;

    const sCenter = Vector2.centroid([snap.points[0]!, snap.points[2]!]);
    const angle = Vector2.from(snap.points[di]!).angleTo(Vector2.from(snap.points[a1i]!));
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const toL = (wx: number, wy: number) => {
      const rx = wx - sCenter.x,
        ry = wy - sCenter.y;
      return { x: rx * c + ry * s, y: -rx * s + ry * c };
    };
    const toW = (lx: number, ly: number) => ({
      x: sCenter.x + lx * c - ly * s,
      y: sCenter.y + lx * s + ly * c,
    });

    const lA1Snap = toL(snap.points[a1i]!.x, snap.points[a1i]!.y);
    const lOSnap = toL(snap.points[oi]!.x, snap.points[oi]!.y);
    const lDrag = toL(snap.points[di]!.x + dx, snap.points[di]!.y + dy);
    const lO = { ...lOSnap };

    const shareXA1 = Math.abs(lA1Snap.x - lOSnap.x) < 1;
    const shareYA1 = Math.abs(lA1Snap.y - lOSnap.y) < 1;
    const lA2Snap = toL(snap.points[a2i]!.x, snap.points[a2i]!.y);

    let lA1: { x: number; y: number };
    let lA2: { x: number; y: number };
    if (shareXA1 && !shareYA1) {
      lA1 = { x: lA1Snap.x, y: lDrag.y };
      lA2 = { x: lDrag.x, y: lA2Snap.y };
    } else if (shareYA1 && !shareXA1) {
      lA1 = { x: lDrag.x, y: lA1Snap.y };
      lA2 = { x: lA2Snap.x, y: lDrag.y };
    } else {
      lA1 = { x: lA1Snap.x, y: lDrag.y };
      lA2 = { x: lDrag.x, y: lA2Snap.y };
    }

    if (Math.abs(lDrag.x - lO.x) < 2 || Math.abs(lDrag.y - lO.y) < 2) return;

    const wd = toW(lDrag.x, lDrag.y);
    const w1 = toW(lA1.x, lA1.y);
    const wo = toW(lO.x, lO.y);
    const w2 = toW(lA2.x, lA2.y);

    points[di].x = wd.x;
    points[di].y = wd.y;
    points[a1i].x = w1.x;
    points[a1i].y = w1.y;
    points[oi].x = wo.x;
    points[oi].y = wo.y;
    points[a2i].x = w2.x;
    points[a2i].y = w2.y;
  },
};
