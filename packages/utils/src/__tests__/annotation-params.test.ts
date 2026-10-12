import { describe, expect, it } from 'vitest';
import {
  MIN_DIMENSION,
  circleFromPoints,
  circleToPoints,
  ellipseFromPoints,
  ellipseToPoints,
  isEditableDimension,
  lineAngleDeg,
  lineFromPoints,
  lineLength,
  lineToPoints,
  lineWithAngle,
  normalizeAngleDeg,
  obbShapeFromPoints,
  obbShapeToPoints,
  polygonStats,
  rectFromPoints,
  rectToPoints,
  type ObbShapeParams,
} from '../annotation-params';
import type { Point } from '../obb-geometry';
import { obbToPoints } from '../obb-geometry';

/**
 * 往返单测。
 *
 * 这一层是详情面板重做的地基：面板把「控制点 ↔ 参数」的换算交给纯函数，
 * 换算本身必须**精确互逆**，否则用户每改一次坐标形状就漂一点。
 * 所以这里除了固定用例，还用固定种子的随机扰动跑几百组，
 * 并额外验证「反复绕圈不累积误差」。
 */

/** 固定种子的 PRNG：同一份测试永远跑同一批随机样本，失败可复现 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 图像坐标量级下 1e-6 像素远低于任何可见精度，也远低于输入框的 0.01 步长 */
const EPS = 1e-6;

function expectPoint(actual: Point, expected: Point): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(EPS);
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(EPS);
}

function expectPoints(actual: readonly Point[], expected: readonly Point[]): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expectPoint(actual[i]!, expected[i]!);
}

/** 坐标量级：标注坐标落在图像内，几千像素是常态 */
const COORD_RANGE = 8000;

describe('normalizeAngleDeg', () => {
  it('把角度折进 (-180, 180]', () => {
    expect(normalizeAngleDeg(0)).toBe(0);
    expect(normalizeAngleDeg(180)).toBe(180);
    expect(normalizeAngleDeg(181)).toBe(-179);
    expect(normalizeAngleDeg(-180)).toBe(180);
    expect(normalizeAngleDeg(360)).toBe(0);
    expect(normalizeAngleDeg(-270)).toBe(90);
    expect(normalizeAngleDeg(540)).toBe(180);
    expect(normalizeAngleDeg(-540)).toBe(180);
  });

  it('非有限输入退回 0，不让 NaN 混进几何', () => {
    expect(normalizeAngleDeg(Number.NaN)).toBe(0);
    expect(normalizeAngleDeg(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('是幂等的', () => {
    const rnd = mulberry32(1);
    for (let i = 0; i < 200; i++) {
      const a = (rnd() - 0.5) * 1000;
      expect(normalizeAngleDeg(normalizeAngleDeg(a))).toBeCloseTo(normalizeAngleDeg(a), 12);
    }
  });
});

describe('isEditableDimension', () => {
  it('只接受有限且不小于最小值的尺寸', () => {
    expect(isEditableDimension(MIN_DIMENSION)).toBe(true);
    expect(isEditableDimension(1)).toBe(true);
    expect(isEditableDimension(0)).toBe(false);
    expect(isEditableDimension(-3)).toBe(false);
    expect(isEditableDimension(Number.NaN)).toBe(false);
  });
});

describe('矩形', () => {
  it('两种锚点都精确还原对角点', () => {
    const pts: Point[] = [
      { x: 100.5, y: 40.25 },
      { x: 320.75, y: 260.125 },
    ];
    for (const anchor of ['topLeft', 'center'] as const) {
      const p = rectFromPoints(pts, anchor);
      expectPoints(rectToPoints(p), pts);
    }
  });

  it('锚点只改 (x, y) 的含义，不改几何', () => {
    const pts: Point[] = [
      { x: 10, y: 20 },
      { x: 30, y: 60 },
    ];
    const tl = rectFromPoints(pts, 'topLeft');
    const c = rectFromPoints(pts, 'center');
    expect(tl.x).toBe(10);
    expect(tl.y).toBe(20);
    expect(c.x).toBe(20);
    expect(c.y).toBe(40);
    expect(tl.w).toBe(c.w);
    expect(tl.h).toBe(c.h);
  });

  it('无序的对角点先归一化，左上角锚点仍然指向真正的左上', () => {
    const swapped: Point[] = [
      { x: 30, y: 60 },
      { x: 10, y: 20 },
    ];
    const p = rectFromPoints(swapped, 'topLeft');
    expect(p.x).toBe(10);
    expect(p.y).toBe(20);
    expect(p.w).toBe(20);
    expect(p.h).toBe(40);
  });

  it('随机扰动下往返精确（两种锚点 × 300 组）', () => {
    const rnd = mulberry32(20261010);
    for (let i = 0; i < 300; i++) {
      const x = (rnd() - 0.5) * COORD_RANGE;
      const y = (rnd() - 0.5) * COORD_RANGE;
      const w = rnd() * 1000;
      const h = rnd() * 1000;
      for (const anchor of ['topLeft', 'center'] as const) {
        const pts = rectToPoints({ anchor, x, y, w, h });
        expectPoints(rectToPoints(rectFromPoints(pts, anchor)), pts);
      }
    }
  });
});

describe('圆', () => {
  it('往返精确', () => {
    const pts = circleToPoints({ cx: 50.5, cy: -20.25, r: 123.75 });
    expectPoints(circleToPoints(circleFromPoints(pts)), pts);
  });

  it('半径取两点距离，圆周点不在正右也一样', () => {
    const p = circleFromPoints([
      { x: 0, y: 0 },
      { x: 3, y: 4 },
    ]);
    expect(p.r).toBeCloseTo(5, 12);
    // 写回时圆周点固定落在正右，这是存储约定
    expectPoints(circleToPoints(p), [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ]);
  });

  it('随机扰动下往返精确', () => {
    const rnd = mulberry32(7);
    for (let i = 0; i < 300; i++) {
      const pts = circleToPoints({
        cx: (rnd() - 0.5) * COORD_RANGE,
        cy: (rnd() - 0.5) * COORD_RANGE,
        r: rnd() * 2000,
      });
      expectPoints(circleToPoints(circleFromPoints(pts)), pts);
    }
  });
});

describe('椭圆', () => {
  it('往返精确，半径取坐标差而非欧氏距离', () => {
    const pts = ellipseToPoints({ cx: 10, cy: 20, rx: 30.5, ry: 7.25 });
    const p = ellipseFromPoints(pts);
    expect(p.rx).toBeCloseTo(30.5, 12);
    expect(p.ry).toBeCloseTo(7.25, 12);
    expectPoints(ellipseToPoints(p), pts);
  });

  it('随机扰动下往返精确', () => {
    const rnd = mulberry32(11);
    for (let i = 0; i < 300; i++) {
      const pts = ellipseToPoints({
        cx: (rnd() - 0.5) * COORD_RANGE,
        cy: (rnd() - 0.5) * COORD_RANGE,
        rx: rnd() * 1500,
        ry: rnd() * 1500,
      });
      expectPoints(ellipseToPoints(ellipseFromPoints(pts)), pts);
    }
  });
});

describe('线段', () => {
  it('往返精确，长度与角度是派生量', () => {
    const p = lineFromPoints([
      { x: 0, y: 0 },
      { x: 3, y: 4 },
    ]);
    expectPoints(lineToPoints(p), [
      { x: 0, y: 0 },
      { x: 3, y: 4 },
    ]);
    expect(lineLength(p)).toBeCloseTo(5, 12);
    // 屏幕上「左下 → 右上」应当读成正角：y 轴朝下，所以是 -atan2
    expect(lineAngleDeg(p)).toBeCloseTo((-Math.atan2(4, 3) * 180) / Math.PI, 12);
  });

  it('左下到右上读作正角，右下到左上读作负角', () => {
    expect(
      lineAngleDeg({
        x1: 0,
        y1: 100,
        x2: 100,
        y2: 0,
      }),
    ).toBeCloseTo(45, 9);
    expect(
      lineAngleDeg({
        x1: 0,
        y1: 0,
        x2: 100,
        y2: 100,
      }),
    ).toBeCloseTo(-45, 9);
  });

  it('改角度固定起点转终点，长度不变，90° 往上转', () => {
    const p = { x1: 100, y1: 200, x2: 130, y2: 240 };
    const rotated = lineWithAngle(p, 90);
    expect(rotated.x1).toBe(100);
    expect(rotated.y1).toBe(200);
    expect(lineLength(rotated)).toBeCloseTo(lineLength(p), 12);
    expect(lineAngleDeg(rotated)).toBeCloseTo(90, 9);
    // 逆时针 90° 在屏幕上是「朝上」，y 变小
    expect(rotated.y2).toBeLessThan(rotated.y1);
    expect(rotated.x2).toBeCloseTo(100, 9);
  });

  it('零长度线段转不动，原样返回', () => {
    const p = { x1: 5, y1: 5, x2: 5, y2: 5 };
    expect(lineWithAngle(p, 33)).toEqual(p);
  });

  it('随机扰动下往返精确，转到任意角度后起点不动', () => {
    const rnd = mulberry32(13);
    for (let i = 0; i < 300; i++) {
      const pts = lineToPoints({
        x1: (rnd() - 0.5) * COORD_RANGE,
        y1: (rnd() - 0.5) * COORD_RANGE,
        x2: (rnd() - 0.5) * COORD_RANGE,
        y2: (rnd() - 0.5) * COORD_RANGE,
      });
      expectPoints(lineToPoints(lineFromPoints(pts)), pts);

      const p = lineFromPoints(pts);
      const rot = lineWithAngle(p, (rnd() - 0.5) * 720);
      expectPoint({ x: rot.x1, y: rot.y1 }, { x: p.x1, y: p.y1 });
    }
  });
});

describe('OBB', () => {
  it('往返精确，中心就是四角均值', () => {
    const pts = obbShapeToPoints({ cx: 120.5, cy: -30.25, w: 100, h: 40, angleDeg: 30 });
    const p = obbShapeFromPoints(pts);
    expect(p.cx).toBeCloseTo(120.5, 9);
    expect(p.cy).toBeCloseTo(-30.25, 9);
    expect(p.w).toBeCloseTo(100, 9);
    expect(p.h).toBeCloseTo(40, 9);
    expect(p.angleDeg).toBeCloseTo(30, 9);
    expectPoints(obbShapeToPoints(p), pts);

    const meanX = pts.reduce((s, q) => s + q.x, 0) / 4;
    const meanY = pts.reduce((s, q) => s + q.y, 0) / 4;
    expect(p.cx).toBeCloseTo(meanX, 9);
    expect(p.cy).toBeCloseTo(meanY, 9);
  });

  it('读出来的角永远落在规范区间 (-180, 180]，且屏幕逆时针为正', () => {
    // 用 obb-geometry 直接造角，绕开 obbShapeToPoints 的归一化与符号约定。
    // obb-geometry 的 angle 是 atan2 语义（屏幕上顺时针为正），对外要翻号。
    expect(
      obbShapeFromPoints(obbToPoints({ cx: 0, cy: 0, w: 10, h: 4, angle: Math.PI / 4 })).angleDeg,
    ).toBeCloseTo(-45, 9);
    expect(
      obbShapeFromPoints(obbToPoints({ cx: 0, cy: 0, w: 10, h: 4, angle: -Math.PI / 4 })).angleDeg,
    ).toBeCloseTo(45, 9);
    // 270°（屏幕顺时针）= 视觉上的逆时针 90°
    const raw = obbToPoints({ cx: 0, cy: 0, w: 10, h: 4, angle: (270 * Math.PI) / 180 });
    expect(obbShapeFromPoints(raw).angleDeg).toBeCloseTo(90, 9);
  });

  it('宽高取绝对值，负值不产生镜像', () => {
    const pts = obbShapeToPoints({ cx: 0, cy: 0, w: -50, h: -20, angleDeg: 0 });
    const p = obbShapeFromPoints(pts);
    expect(p.w).toBeCloseTo(50, 9);
    expect(p.h).toBeCloseTo(20, 9);
  });

  it('随机扰动下往返精确（300 组，含任意角度）', () => {
    const rnd = mulberry32(424242);
    for (let i = 0; i < 300; i++) {
      const base = {
        cx: (rnd() - 0.5) * COORD_RANGE,
        cy: (rnd() - 0.5) * COORD_RANGE,
        w: 1 + rnd() * 2000,
        h: 1 + rnd() * 2000,
        angleDeg: (rnd() - 0.5) * 720,
      };
      const pts = obbShapeToPoints(base);
      const back = obbShapeFromPoints(pts);
      expect(back.w).toBeCloseTo(base.w, 6);
      expect(back.h).toBeCloseTo(base.h, 6);
      expect(normalizeAngleDeg(back.angleDeg)).toBeCloseTo(normalizeAngleDeg(base.angleDeg), 6);
      expectPoints(obbShapeToPoints(back), pts);
    }
  });

  it('反复「参数→角点→参数」绕圈不累积误差', () => {
    const rnd = mulberry32(99);
    for (let i = 0; i < 20; i++) {
      const start: ObbShapeParams = {
        cx: (rnd() - 0.5) * COORD_RANGE,
        cy: (rnd() - 0.5) * COORD_RANGE,
        w: 1 + rnd() * 1000,
        h: 1 + rnd() * 1000,
        angleDeg: (rnd() - 0.5) * 360,
      };
      let cur = start;
      for (let round = 0; round < 200; round++) {
        cur = obbShapeFromPoints(obbShapeToPoints(cur));
      }
      expect(Math.abs(cur.cx - start.cx)).toBeLessThan(EPS);
      expect(Math.abs(cur.cy - start.cy)).toBeLessThan(EPS);
      expect(Math.abs(cur.w - start.w)).toBeLessThan(EPS);
      expect(Math.abs(cur.h - start.h)).toBeLessThan(EPS);
      expect(
        Math.abs(normalizeAngleDeg(cur.angleDeg) - normalizeAngleDeg(start.angleDeg)),
      ).toBeLessThan(EPS);
    }
  });
});

describe('polygonStats', () => {
  it('正方形：周长 4a、面积 a²', () => {
    const s = polygonStats([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]);
    expect(s.count).toBe(4);
    expect(s.perimeter).toBeCloseTo(40, 12);
    expect(s.area).toBeCloseTo(100, 12);
    expect(s.minX).toBe(0);
    expect(s.maxY).toBe(10);
  });

  it('顶点顺序反过来面积仍是正的', () => {
    const ccw = polygonStats([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ]);
    const cw = polygonStats([
      { x: 0, y: 0 },
      { x: 0, y: 10 },
      { x: 10, y: 0 },
    ]);
    expect(ccw.area).toBeCloseTo(cw.area, 12);
    expect(ccw.area).toBeCloseTo(50, 12);
  });

  it('不足 3 点不计周长（不闭合）', () => {
    expect(
      polygonStats([
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ]).perimeter,
    ).toBe(0);
    expect(polygonStats([]).count).toBe(0);
  });
});
