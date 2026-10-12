/**
 * 标注参数化几何 —— 详情面板的显示/编辑模型。
 *
 * 落盘的 `Annotation.points` 是**控制点**，而用户在面板里理解的是「中心点 + 宽 + 高 + 角度」
 * 这类**参数**。两者是同一个形状的两种等价表示，本模块负责双向换算，
 * 并把换算规则钉死成可单测的纯函数。
 *
 * 三条铁律（对应详情面板重做的交互规则 D / E / F）：
 *
 * 1. **参数为准，不反推**：写回时永远从参数重算控制点。
 *    「控制点 → 参数 → 显示 → 用户改 → 参数 → 控制点」绕一圈就吃掉一点精度，
 *    反复编辑上千次后形状会肉眼可见地漂。所以面板内部以参数对象为真源，
 *    只在**选中对象变化**时才从控制点读一次参数。
 * 2. **往返精确**：`toPoints(fromPoints(pts, a), a)` 还原 `pts`，
 *    `fromPoints(toPoints(p), p.anchor)` 还原 `p`。这是 P1 单测钉住的不变量。
 * 3. **不静默钳制**：越界输入就地报红（见 {@link isEditableDimension}），
 *    换算函数本身只做几何，不替调用方做产品决定。
 *
 * **角度一律按屏幕上的逆时针为正**。图像坐标 y 轴朝下，`atan2` 算出来的是
 * 「顺时针为正」，直接显示会让「左下 → 右上」这种线读成负角，与常识相反。
 * 所以对外的 `angleDeg` 是 `-atan2(dy, dx)` 的度数；换算只发生在这里，
 * 面板和测试都不必再自己翻符号。
 *
 * 全部是纯函数：不碰 Vue、不碰 store、不碰画布、不碰落盘。
 */

import { obbFromPoints, obbToPoints, type Point } from './obb-geometry';

// `Point` 由 obb-geometry 提供，这里不再重复导出 —— 两个 `export *` 撞名会让
// 工具桶（src/index.ts）同时导出两个 Point，消费方拿到的是「不可见的歧义导出」。

// ── 通用 ──────────────────────────────────────────────────────────

/**
 * 尺寸类参数（宽 / 高 / 半径）的最小值。
 *
 * 定成 0.01 而不是 1：坐标输入框的步长就是 0.01，用同一个量级才不会出现
 * 「能输入 0.5 的坐标却不能输入 0.5 的宽度」这种割裂。真正的下限是「大于 0」，
 * 这里只是给输入校验一个统一的门槛。
 */
export const MIN_DIMENSION = 0.01;

/** 尺寸类参数是否合法（有限数且不小于 {@link MIN_DIMENSION}） */
export function isEditableDimension(v: number): boolean {
  return Number.isFinite(v) && v >= MIN_DIMENSION;
}

/**
 * 把角度折进规范区间 **(-180°, 180°]**。
 *
 * 与 `obbFromPoints` 里 `atan2` 的取值区间严格一致，所以「读出来的角」和
 * 「写回去的角」是同一套表示，往返不会在 180° 处跳变。
 *
 * 只做 ±360° 的整圈折叠 —— 转一整圈是恒等变换，形状完全不变。
 * **刻意不做**「±90° 时交换宽高」那种折叠：那会让用户拖旋转手柄越过 90° 的一瞬间，
 * 面板上的「宽 / 高」两个框互换含义，还会改写角点顺序（只读角点列表跟着变）。
 * 转一整圈是恒等变换，形状完全不变，所以只做 ±360° 折叠就够了。
 */
export function normalizeAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

// ── 参数对象 ──────────────────────────────────────────────────────

/**
 * 矩形锚点：坐标 (x, y) 指的是哪一点。
 *
 * 只有轴对齐矩形才给锚点选择 —— 它的「左上角」在任何缩放/平移下都是同一个角。
 * OBB 旋转之后「左上」就不唯一了（谁算左上取决于角度），所以 OBB 只认中心点，
 * 见 {@link ObbShapeParams}。
 */
export type RectAnchor = 'topLeft' | 'center';

/** 轴对齐矩形（rectangle / pose 外框）的参数 */
export interface RectParams {
  anchor: RectAnchor;
  /** 锚点 X */
  x: number;
  /** 锚点 Y */
  y: number;
  w: number;
  h: number;
}

/** 圆形参数 */
export interface CircleParams {
  cx: number;
  cy: number;
  r: number;
}

/** 椭圆参数 */
export interface EllipseParams {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/** 线段参数：就是两个端点，长度和角度是派生量 */
export interface LineParams {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 单点参数 */
export interface PointParams {
  x: number;
  y: number;
}

/**
 * 旋转矩形（OBB）参数。
 *
 * **只认中心点**，不像 rectangle 那样给锚点选择：旋转之后四个角谁算「左上」
 * 取决于角度，用户看到的和存储顺序对不上；只有中心点在任何角度下都唯一稳定。
 * 角点坐标仍然只读地留在面板的折叠区里。
 */
export interface ObbShapeParams {
  /** 中心 X */
  cx: number;
  /** 中心 Y */
  cy: number;
  w: number;
  h: number;
  /** 旋转角（度），规范区间 (-180, 180] */
  angleDeg: number;
}

// ── 矩形 / pose 外框 ─────────────────────────────────────────────

/**
 * 从对角两点读出矩形参数。
 *
 * 存储约定是 `[左上, 右下]`（引擎 Rect 的 x/y + width/height），
 * 这里仍然先取 min/max 再算 —— 早期记录或外部工具写进来的点不保证有序，
 * 先归一化才能让「锚点 = 左上角」永远指向真正的左上角。
 *
 * @param points 对角两点
 * @param anchor (x, y) 指哪一点
 */
export function rectFromPoints(points: readonly Point[], anchor: RectAnchor): RectParams {
  const a = points[0]!;
  const b = points[1] ?? a;
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return {
    anchor,
    x: anchor === 'center' ? (minX + maxX) / 2 : minX,
    y: anchor === 'center' ? (minY + maxY) / 2 : minY,
    w: maxX - minX,
    h: maxY - minY,
  };
}

/**
 * 从矩形参数生成对角两点（`[左上, 右下]`）。
 *
 * 永远输出有序的 min / max 角，所以 `w`/`h` 即使被填成负数也会先归一成正的边长。
 */
export function rectToPoints(p: RectParams): Point[] {
  const hw = Math.abs(p.w) / 2;
  const hh = Math.abs(p.h) / 2;
  const minX = p.anchor === 'center' ? p.x - hw : p.x;
  const minY = p.anchor === 'center' ? p.y - hh : p.y;
  return [
    { x: minX, y: minY },
    { x: minX + hw * 2, y: minY + hh * 2 },
  ];
}

// ── 圆 ───────────────────────────────────────────────────────────

/**
 * 从 `[圆心, 圆周点]` 读出圆参数。半径取两点距离。
 */
export function circleFromPoints(points: readonly Point[]): CircleParams {
  const c = points[0]!;
  const e = points[1] ?? c;
  return { cx: c.x, cy: c.y, r: Math.hypot(e.x - c.x, e.y - c.y) };
}

/** 从圆参数生成 `[圆心, (cx + r, cy)]`，与 engine-bridge 的存储约定一致 */
export function circleToPoints(p: CircleParams): Point[] {
  return [
    { x: p.cx, y: p.cy },
    { x: p.cx + p.r, y: p.cy },
  ];
}

// ── 椭圆 ─────────────────────────────────────────────────────────

/**
 * 从 `[中心, X 半径点, Y 半径点]` 读出椭圆参数。
 *
 * 存储约定里第二点恒为 `(cx + rx, cy)`、第三点恒为 `(cx, cy + ry)`，
 * 所以直接取坐标差就是精确互逆的半径；用欧氏距离反而会在点偏离轴时算错。
 */
export function ellipseFromPoints(points: readonly Point[]): EllipseParams {
  const c = points[0]!;
  const px = points[1] ?? c;
  const py = points[2] ?? c;
  return { cx: c.x, cy: c.y, rx: px.x - c.x, ry: py.y - c.y };
}

/** 从椭圆参数生成 `[中心, (cx+rx, cy), (cx, cy+ry)]` */
export function ellipseToPoints(p: EllipseParams): Point[] {
  return [
    { x: p.cx, y: p.cy },
    { x: p.cx + p.rx, y: p.cy },
    { x: p.cx, y: p.cy + p.ry },
  ];
}

// ── 线段 ─────────────────────────────────────────────────────────

/** 从两点读出线段参数 */
export function lineFromPoints(points: readonly Point[]): LineParams {
  const a = points[0]!;
  const b = points[1] ?? a;
  return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
}

/** 从线段参数生成两点 */
export function lineToPoints(p: LineParams): Point[] {
  return [
    { x: p.x1, y: p.y1 },
    { x: p.x2, y: p.y2 },
  ];
}

/** 线段长度（派生量，只读） */
export function lineLength(p: LineParams): number {
  return Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
}

/** 线段角度（度，屏幕逆时针为正，规范区间 (-180, 180]，派生量，只读） */
export function lineAngleDeg(p: LineParams): number {
  return normalizeAngleDeg((-Math.atan2(p.y2 - p.y1, p.x2 - p.x1) * 180) / Math.PI);
}

/**
 * 改线段角度 —— **固定起点转终点**。
 *
 * 与「起点 = 锚点」的直觉一致：改角度时起点纹丝不动，终点绕它转。
 * 另一种「固定中点转两端」会让两个端点同时飞走，用户很难对上。
 *
 * 长度保持不变；长度为 0 时无从转起，原样返回。
 */
export function lineWithAngle(p: LineParams, angleDeg: number): LineParams {
  const len = lineLength(p);
  if (len === 0) return { ...p };
  const rad = (normalizeAngleDeg(angleDeg) * Math.PI) / 180;
  return {
    x1: p.x1,
    y1: p.y1,
    // y 轴朝下：逆时针为正的角度要减去 sin 分量
    x2: p.x1 + len * Math.cos(rad),
    y2: p.y1 - len * Math.sin(rad),
  };
}

// ── OBB（旋转矩形）────────────────────────────────────────────────

/**
 * 从 4 角点读出 OBB 参数。
 *
 * `w` / `h` / `angle` 走仓库里已有的 {@link obbFromPoints}（中心 = 四角均值、
 * `w` = 第 0→1 边长、`h` = 第 0→3 边长、`angle` = 第 0→1 边的 atan2），
 * 这里只补上角度的度/归一化换算。
 *
 * @param points 4 个角点，顺时针：左上→右上→右下→左下
 */
export function obbShapeFromPoints(points: readonly Point[]): ObbShapeParams {
  const pts =
    points.length >= 4 ? points.slice(0, 4) : [points[0]!, points[0]!, points[0]!, points[0]!];
  const { cx, cy, w, h, angle } = obbFromPoints(pts);
  return { cx, cy, w, h, angleDeg: normalizeAngleDeg((-angle * 180) / Math.PI) };
}

/**
 * 从 OBB 参数生成 4 角点。
 *
 * 与 {@link obbShapeFromPoints} 严格互逆：中心取四角均值，所以由中心生成的
 * 四角再读回去还是同一个中心。
 */
export function obbShapeToPoints(p: ObbShapeParams): Point[] {
  return obbToPoints({
    cx: p.cx,
    cy: p.cy,
    w: Math.abs(p.w),
    h: Math.abs(p.h),
    angle: (-normalizeAngleDeg(p.angleDeg) * Math.PI) / 180,
  });
}

// ── 多边形统计（只读）─────────────────────────────────────────────

/** 多边形的只读统计量 */
export interface PolygonStats {
  count: number;
  perimeter: number;
  /** 鞋带公式面积（恒为正） */
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** 计算多边形的顶点数 / 周长 / 面积 / 包围盒，全部只读 */
export function polygonStats(points: readonly Point[]): PolygonStats {
  const n = points.length;
  if (n === 0) return { count: 0, perimeter: 0, area: 0, minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = points[0]!.x;
  let minY = points[0]!.y;
  let maxX = minX;
  let maxY = minY;
  let perimeter = 0;
  let twiceArea = 0;
  for (let i = 0; i < n; i++) {
    const cur = points[i]!;
    if (cur.x < minX) minX = cur.x;
    if (cur.y < minY) minY = cur.y;
    if (cur.x > maxX) maxX = cur.x;
    if (cur.y > maxY) maxY = cur.y;
    const next = points[(i + 1) % n]!;
    perimeter += Math.hypot(next.x - cur.x, next.y - cur.y);
    twiceArea += cur.x * next.y - next.x * cur.y;
  }
  // 不闭合的折线不该算上首尾那条边
  if (n < 3) perimeter = 0;
  return { count: n, perimeter, area: Math.abs(twiceArea) / 2, minX, minY, maxX, maxY };
}
