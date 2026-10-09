/**
 * OBB（旋转矩形）几何工具。
 *
 * OBB 在 Annotation 中存储为 4 个角点（顺时针：左上→右上→右下→左下），
 * 本模块提供从角点推算 (cx, cy, w, h, angle) 以及反向生成角点的工具函数。
 */

export interface Point {
  x: number;
  y: number;
}

export interface ObbParams {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** 旋转角度（弧度），逆时针为正 */
  angle: number;
}

/** 从 4 角点推算 OBB 参数。角点顺序：左上→右上→右下→左下（顺时针）。 */
export function obbFromPoints(pts: Point[]): ObbParams {
  const cx = (pts[0]!.x + pts[1]!.x + pts[2]!.x + pts[3]!.x) / 4;
  const cy = (pts[0]!.y + pts[1]!.y + pts[2]!.y + pts[3]!.y) / 4;
  const w = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
  const h = Math.hypot(pts[3]!.x - pts[0]!.x, pts[3]!.y - pts[0]!.y);
  const angle = Math.atan2(pts[1]!.y - pts[0]!.y, pts[1]!.x - pts[0]!.x);
  return { cx, cy, w, h, angle };
}

/** 从 OBB 参数生成 4 角点。返回顺时针：左上→右上→右下→左下。 */
export function obbToPoints(p: ObbParams): Point[] {
  const cos = Math.cos(p.angle);
  const sin = Math.sin(p.angle);
  const hw = p.w / 2;
  const hh = p.h / 2;
  // 局部坐标（左上→右上→右下→左下）
  const local: Point[] = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];
  return local.map(lp => ({
    x: p.cx + lp.x * cos - lp.y * sin,
    y: p.cy + lp.x * sin + lp.y * cos,
  }));
}

/** 绕中心旋转一个点。 */
export function rotatePoint(px: number, py: number, cx: number, cy: number, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

/** 从 4 角点计算 OBB 中心。 */
export function obbCenter(pts: Point[]): Point {
  return {
    x: (pts[0]!.x + pts[1]!.x + pts[2]!.x + pts[3]!.x) / 4,
    y: (pts[0]!.y + pts[1]!.y + pts[2]!.y + pts[3]!.y) / 4,
  };
}

/** 两点之间的角度（弧度）。 */
export function angleBetween(x1: number, y1: number, x2: number, y2: number): number {
  return Math.atan2(y2 - y1, x2 - x1);
}
