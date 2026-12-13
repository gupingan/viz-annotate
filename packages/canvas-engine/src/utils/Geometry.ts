import { Vector2 } from '../math/Vector2';
import type { IRect, Vector2d } from '../types';

/**
 * 几何工具函数
 *
 * 从旧项目 viz-annotate 的命中测试逻辑迁移而来，
 * 以纯函数形式提供，不依赖任何 Vue 或 Canvas 状态。
 */

// ---------------------------------------------------------------------------
// 点到线段
// ---------------------------------------------------------------------------

/**
 * 计算点到线段的最短距离。
 *
 * 来源：桌面端旧画布实现的 `distToSegment()`
 */
export function pointToSegmentDistance(p: Vector2, a: Vector2, b: Vector2): number {
  const ab = b.sub(a);
  const len2 = ab.lengthSq();
  if (len2 === 0) return p.distanceTo(a);
  let t = p.sub(a).dot(ab) / len2;
  t = Math.max(0, Math.min(1, t));
  const projection = a.add(ab.scale(t));
  return p.distanceTo(projection);
}

/**
 * 计算点到线段的最近投影点。
 */
export function pointToSegmentProjection(p: Vector2, a: Vector2, b: Vector2): Vector2 {
  const ab = b.sub(a);
  const len2 = ab.lengthSq();
  if (len2 === 0) return a.clone();
  let t = p.sub(a).dot(ab) / len2;
  t = Math.max(0, Math.min(1, t));
  return a.add(ab.scale(t));
}

// ---------------------------------------------------------------------------
// 多边形
// ---------------------------------------------------------------------------

/**
 * 射线法：判断点是否在多边形内部。
 *
 * 来源：桌面端旧画布实现的 `hitTestPolygon()` 的射线法部分
 */
export function pointInPolygon(point: Vector2, polygon: Vector2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i]!;
    const pj = polygon[j]!;
    if (
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 点到 AABB 包围盒的最短距离。
 *
 * 将点 clamp 到矩形范围内，计算 clamp 点到原点的距离。
 * 点在矩形内部时返回 0。
 */
function pointToAABB(p: Vector2, rect: IRect): number {
  const cx = Math.max(rect.x, Math.min(p.x, rect.x + rect.width));
  const cy = Math.max(rect.y, Math.min(p.y, rect.y + rect.height));
  const dx = p.x - cx;
  const dy = p.y - cy;
  return Math.sqrt(dx * dx + dy * dy);
}

// ---------------------------------------------------------------------------
// BVH（Bounding Volume Hierarchy）加速结构
// ---------------------------------------------------------------------------

/** BVH 叶节点最大边数，不超过此值时不再分裂 */
const LEAF_MAX_SIZE = 4;

/** 线段的 AABB（由两端点组成） */
interface SegmentAABB {
  a: Vector2;
  b: Vector2;
  /** 线段中点（用于分裂排序） */
  midX: number;
  midY: number;
  /** 线段的 AABB */
  bounds: IRect;
}

/** BVH 树节点 */
interface BVHNode {
  /** 该节点覆盖的 AABB */
  bounds: IRect;
  /** 叶节点存储的线段 */
  segments: SegmentAABB[] | null;
  /** 内部节点的子节点 */
  left: BVHNode | null;
  right: BVHNode | null;
}

/**
 * 多边形边 BVH 加速结构。
 *
 * 构建阶段：递归地按空间位置将边二分，直到每组 ≤ LEAF_MAX_SIZE 条边，
 *           为每个节点计算包裹所有子节点的 AABB。
 * 查询阶段：DFS 遍历，若点到某子树 AABB 距离 ≥ 当前最短距离则剪枝跳过。
 *
 * 构造后实例可复用（多边形顶点不变时无需重建）。
 */
export class SegmentBVH {
  private root: BVHNode | null = null;

  /**
   * 从多边形顶点构建 BVH。
   * @param polygon 多边形顶点（闭合：最后一条边自动连接到第一个点）
   */
  constructor(polygon: Vector2[]) {
    if (polygon.length < 2) {
      this.root = null;
      return;
    }

    // 收集所有边
    const segments: SegmentAABB[] = [];
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[j]!;
      const b = polygon[i]!;
      segments.push({
        a,
        b,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        bounds: {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.abs(b.x - a.x),
          height: Math.abs(b.y - a.y),
        },
      });
    }

    this.root = this.build(segments, 0);
  }

  // -------------------------------------------------------------------------
  // 构建
  // -------------------------------------------------------------------------

  private build(segs: SegmentAABB[], depth: number): BVHNode {
    // 计算当前组的总 AABB
    const bounds = this.computeGroupAABB(segs);

    // 叶节点：边数足够少
    if (segs.length <= LEAF_MAX_SIZE) {
      return { bounds, segments: segs, left: null, right: null };
    }

    // 交替按 X / Y 轴分裂
    const axis = depth % 2;
    // 按中点排序
    if (axis === 0) {
      segs.sort((s1, s2) => s1.midX - s2.midX);
    } else {
      segs.sort((s1, s2) => s1.midY - s2.midY);
    }

    const mid = segs.length >>> 1;
    const left = this.build(segs.slice(0, mid), depth + 1);
    const right = this.build(segs.slice(mid), depth + 1);

    return { bounds, segments: null, left, right };
  }

  private computeGroupAABB(segs: SegmentAABB[]): IRect {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const s of segs) {
      if (s.bounds.x < minX) minX = s.bounds.x;
      if (s.bounds.y < minY) minY = s.bounds.y;
      const sx = s.bounds.x + s.bounds.width;
      const sy = s.bounds.y + s.bounds.height;
      if (sx > maxX) maxX = sx;
      if (sy > maxY) maxY = sy;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  // -------------------------------------------------------------------------
  // 查询
  // -------------------------------------------------------------------------

  /**
   * 查询点到多边形所有边的最短距离。
   * @returns 最短距离
   */
  query(point: Vector2): number {
    if (!this.root) return Infinity;
    return this.queryNode(this.root, point, Infinity);
  }

  private queryNode(node: BVHNode, point: Vector2, bestDist: number): number {
    // 剪枝：到节点 AABB 的距离已超过当前最短距离
    const distToNode = pointToAABB(point, node.bounds);
    if (distToNode >= bestDist) return bestDist;

    // 叶节点：逐边计算
    if (node.segments) {
      for (const seg of node.segments) {
        const d = pointToSegmentDistance(point, seg.a, seg.b);
        if (d < bestDist) bestDist = d;
      }
      return bestDist;
    }

    // 内部节点：先访问距离更近的子树（提升剪枝效率）
    const leftDist = node.left ? pointToAABB(point, node.left.bounds) : Infinity;
    const rightDist = node.right ? pointToAABB(point, node.right.bounds) : Infinity;

    if (leftDist < rightDist) {
      if (node.left) bestDist = this.queryNode(node.left, point, bestDist);
      if (node.right) bestDist = this.queryNode(node.right, point, bestDist);
    } else {
      if (node.right) bestDist = this.queryNode(node.right, point, bestDist);
      if (node.left) bestDist = this.queryNode(node.left, point, bestDist);
    }

    return bestDist;
  }
}

/**
 * 点到多边形边缘的最短距离（便捷函数）。
 *
 * 边数 ≤ LEAF_MAX_SIZE 时使用暴力搜索（避免 BVH 构建开销），
 * 否则构建 BVH 加速查询。
 *
 * 此函数每次调用都会重建 BVH。
 * 对于需要反复查询同一多边形的场景（如 mousemove），
 * 应直接使用 SegmentBVH 实例缓存：
 *
 * ```ts
 * const bvh = new SegmentBVH(polygon);  // 构建一次
 * const d1 = bvh.query(point1);          // 复用查询
 * const d2 = bvh.query(point2);          // 复用查询
 * ```
 */
export function pointToPolygonEdgeDistance(point: Vector2, polygon: Vector2[]): number {
  if (polygon.length <= LEAF_MAX_SIZE) {
    // 暴力搜索：边数少时 BVH 构建开销不值得
    let minDist = Infinity;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const d = pointToSegmentDistance(point, polygon[i]!, polygon[j]!);
      if (d < minDist) minDist = d;
    }
    return minDist;
  }
  const bvh = new SegmentBVH(polygon);
  return bvh.query(point);
}

/**
 * 多边形命中测试：内部命中 或 边缘阈值内。
 *
 * 来源：桌面端旧画布实现的 `hitTestPolygon()`
 */
export function hitTestPolygon(point: Vector2, polygon: Vector2[], threshold: number): boolean {
  if (polygon.length < 3) return false;
  if (pointInPolygon(point, polygon)) return true;
  return pointToPolygonEdgeDistance(point, polygon) < threshold;
}

// ---------------------------------------------------------------------------
// AABB（轴对齐包围盒）
// ---------------------------------------------------------------------------

/**
 * 从点集计算最小 AABB 包围盒。
 */
export function computeAABB(points: Vector2[]): IRect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * AABB 命中测试（带阈值扩展）。
 *
 * 来源：桌面端旧画布实现的 `hitTestRectangle()`
 */
export function hitTestRect(point: Vector2, rect: IRect, threshold: number = 0): boolean {
  return (
    point.x >= rect.x - threshold &&
    point.x <= rect.x + rect.width + threshold &&
    point.y >= rect.y - threshold &&
    point.y <= rect.y + rect.height + threshold
  );
}

// ---------------------------------------------------------------------------
// OBB（有向包围盒）
// ---------------------------------------------------------------------------

export interface ObbParams {
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** 旋转角度（弧度），逆时针为正 */
  angle: number;
}

/**
 * 从 4 角点推算 OBB 参数。
 * 角点顺序：左上→右上→右下→左下（顺时针）。
 *
 * 这里是 OBB 参数化的唯一实现，`packages/utils/src/obb-geometry.ts` 只做字段名适配
 * （那边叫 `w`/`h`，这边叫 `width`/`height`）。要改公式只改这一处。
 *
 * 入参放宽成结构化的 {@link Vector2d}：`Vector2` 天然满足它，调用方无感。
 */
export function obbFromPoints(pts: Vector2d[]): ObbParams {
  const p0 = pts[0]!;
  const p1 = pts[1]!;
  const p2 = pts[2]!;
  const p3 = pts[3]!;
  return {
    cx: (p0.x + p1.x + p2.x + p3.x) / 4,
    cy: (p0.y + p1.y + p2.y + p3.y) / 4,
    width: Math.hypot(p1.x - p0.x, p1.y - p0.y),
    height: Math.hypot(p3.x - p0.x, p3.y - p0.y),
    angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
  };
}

/**
 * 从 OBB 参数生成 4 角点。
 * 返回顺时针：左上→右上→右下→左下。
 *
 * 与 {@link obbFromPoints} 严格互逆；唯一实现在此，utils 侧只做字段名适配。
 */
export function obbToPoints(p: ObbParams): Vector2[] {
  const cos = Math.cos(p.angle);
  const sin = Math.sin(p.angle);
  const hw = p.width / 2;
  const hh = p.height / 2;
  const local: Array<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return local.map(
    ([lx, ly]) => new Vector2(p.cx + lx * cos - ly * sin, p.cy + lx * sin + ly * cos),
  );
}

/**
 * 4 角点的 OBB 中心。
 */
export function obbCenter(pts: Vector2d[]): Vector2 {
  return Vector2.centroid(pts);
}

/** 点集的轴对齐外接框，返回 `[minX, minY, maxX, maxY]` */
function boundsOf(pts: Vector2d[]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return [minX, minY, maxX, maxY];
}

/** 凸包（Andrew 单调链），返回周向排列且不重复首点 */
function convexHull(pts: Vector2d[]): Vector2d[] {
  const sorted = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Vector2d, a: Vector2d, b: Vector2d) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (src: Vector2d[]): Vector2d[] => {
    const chain: Vector2d[] = [];
    for (const p of src) {
      while (
        chain.length >= 2 &&
        cross(chain[chain.length - 2]!, chain[chain.length - 1]!, p) <= 0
      ) {
        chain.pop();
      }
      chain.push(p);
    }
    return chain;
  };
  const lower = half(sorted);
  const upper = half([...sorted].reverse());
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * 一组点的最小面积外接矩形，返回 4 个角点。
 *
 * 逐条凸包边试「这条边贴齐 x 轴」，取外接框面积最小的那个朝向。
 * 角点沿周向排列，顺序与 {@link obbToPoints} 一致（按矩形自身朝向算的
 * 左上→右上→右下→左下），{@link obbFromPoints} 直接认得。
 */
export function minAreaRect(pts: Vector2d[]): Vector2[] {
  if (pts.length === 0) return [];
  const hull = convexHull(pts);
  // 共线或更少的点凑不出凸包，退回轴对齐外接框
  if (hull.length < 3) {
    const [minX, minY, maxX, maxY] = boundsOf(pts);
    return rectCorners(minX, minY, maxX, maxY, 0);
  }

  let bestArea = Infinity;
  let best: Vector2[] = [];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    // 把这条边转到 x 轴上，量完再转回去
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const turned = hull.map(p => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos }));
    const [minX, minY, maxX, maxY] = boundsOf(turned);
    const area = (maxX - minX) * (maxY - minY);
    if (area < bestArea) {
      bestArea = area;
      best = rectCorners(minX, minY, maxX, maxY, angle);
    }
  }
  return best;
}

/** 把旋转坐标系下的轴对齐框转回世界坐标，角点沿周向排列 */
function rectCorners(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  angle: number,
): Vector2[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const local: Array<[number, number]> = [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
  ];
  return local.map(([x, y]) => new Vector2(x * cos - y * sin, x * sin + y * cos));
}

// ---------------------------------------------------------------------------
// 点 / 圆形
// ---------------------------------------------------------------------------

/**
 * 点标注命中测试：欧氏距离阈值。
 *
 * 来源：桌面端旧画布实现的 `hitTestPoint()`
 */
export function hitTestPoint(point: Vector2, center: Vector2, radius: number): boolean {
  return point.distanceTo(center) < radius;
}

// ---------------------------------------------------------------------------
// 线段
// ---------------------------------------------------------------------------

/**
 * 线段命中测试：点到线段的距离在阈值内。
 *
 * 来源：桌面端旧画布实现的 `hitTestLine()`
 */
export function hitTestLine(point: Vector2, a: Vector2, b: Vector2, threshold: number): boolean {
  return pointToSegmentDistance(point, a, b) < threshold;
}

// ---------------------------------------------------------------------------
// 角度
// ---------------------------------------------------------------------------

/**
 * 两点之间的角度（弧度）。
 *
 * 唯一实现在此，utils 侧直接转发。
 */
export function angleBetween(x1: number, y1: number, x2: number, y2: number): number {
  return Math.atan2(y2 - y1, x2 - x1);
}
