/**
 * OBB（旋转矩形）几何工具 —— 字段名适配层。
 *
 * **公式只有一份**，在 `@viz-annotate/canvas-engine` 的 `Geometry.ts` 里。
 * 这一层只做两件事：
 *
 * 1. 字段名转换：这边叫 `w` / `h`，引擎那边叫 `width` / `height`；
 * 2. 点的形态转换：这边是纯对象 {@link Point}，引擎那边是 `Vector2` 实例。
 *
 * 为什么要适配而不是反过来：`@viz-annotate/canvas-engine` 是发 npm 的公开包、
 * 零运行时依赖，**不能**依赖这边这个 private 的 `@viz-annotate/utils`；
 * 反向依赖是唯一可行的方向。要改 OBB 公式请去改引擎那份，这里跟着自动生效。
 */

import {
  angleBetween as engineAngleBetween,
  obbCenter as engineObbCenter,
  obbFromPoints as engineObbFromPoints,
  obbToPoints as engineObbToPoints,
} from '@viz-annotate/canvas-engine';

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

/** 引擎的参数形态（字段名不同，值完全一样） */
interface EngineObbParams {
  cx: number;
  cy: number;
  width: number;
  height: number;
  angle: number;
}

function toEngine(p: ObbParams): EngineObbParams {
  return { cx: p.cx, cy: p.cy, width: p.w, height: p.h, angle: p.angle };
}

function fromEngine(p: EngineObbParams): ObbParams {
  return { cx: p.cx, cy: p.cy, w: p.width, h: p.height, angle: p.angle };
}

/** 从 4 角点推算 OBB 参数。角点顺序：左上→右上→右下→左下（顺时针）。 */
export function obbFromPoints(pts: Point[]): ObbParams {
  return fromEngine(engineObbFromPoints(pts));
}

/** 从 OBB 参数生成 4 角点。返回顺时针：左上→右上→右下→左下。 */
export function obbToPoints(p: ObbParams): Point[] {
  return engineObbToPoints(toEngine(p)).map(v => ({ x: v.x, y: v.y }));
}

/** 从 4 角点计算 OBB 中心。 */
export function obbCenter(pts: Point[]): Point {
  const c = engineObbCenter(pts);
  return { x: c.x, y: c.y };
}

/** 两点之间的角度（弧度）。 */
export function angleBetween(x1: number, y1: number, x2: number, y2: number): number {
  return engineAngleBetween(x1, y1, x2, y2);
}

/**
 * 绕任意中心旋转一个点。
 *
 * 引擎侧只有 `Vector2.rotate`（绕**原点**转），语义不同，所以这一个留在这边。
 */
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
