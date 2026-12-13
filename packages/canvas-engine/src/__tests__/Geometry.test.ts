import { describe, it, expect } from 'vitest';
import { Vector2 } from '../math/Vector2';
import {
  pointToSegmentDistance,
  pointToSegmentProjection,
  pointInPolygon,
  computeAABB,
  obbFromPoints,
  obbToPoints,
  obbCenter,
  minAreaRect,
  hitTestPolygon,
  hitTestPoint,
  hitTestLine,
  angleBetween,
} from '../utils/Geometry';

describe('Geometry', () => {
  // ---------------------------------------------------------------------------
  // pointToSegmentDistance
  // ---------------------------------------------------------------------------

  describe('pointToSegmentDistance', () => {
    const A = new Vector2(0, 0);
    const B = new Vector2(100, 0);

    it('线段中点正上方', () => {
      const d = pointToSegmentDistance(new Vector2(50, 10), A, B);
      expect(d).toBeCloseTo(10, 10);
    });

    it('线段端点附近', () => {
      const d = pointToSegmentDistance(new Vector2(-5, 0), A, B);
      expect(d).toBeCloseTo(5, 10);
    });

    it('线段上的点', () => {
      const d = pointToSegmentDistance(new Vector2(30, 0), A, B);
      expect(d).toBeCloseTo(0, 10);
    });

    it('线段延长线上', () => {
      const d = pointToSegmentDistance(new Vector2(150, 0), A, B);
      expect(d).toBeCloseTo(50, 10);
    });
  });

  // ---------------------------------------------------------------------------
  // pointToSegmentProjection
  // ---------------------------------------------------------------------------

  describe('pointToSegmentProjection', () => {
    it('投影到线段中点', () => {
      const p = pointToSegmentProjection(
        new Vector2(50, 10),
        new Vector2(0, 0),
        new Vector2(100, 0),
      );
      expect(p.x).toBeCloseTo(50, 10);
      expect(p.y).toBeCloseTo(0, 10);
    });

    it('投影到端点（超出范围裁剪）', () => {
      const p = pointToSegmentProjection(
        new Vector2(200, 10),
        new Vector2(0, 0),
        new Vector2(100, 0),
      );
      expect(p.x).toBeCloseTo(100, 10);
      expect(p.y).toBeCloseTo(0, 10);
    });
  });

  // ---------------------------------------------------------------------------
  // pointInPolygon
  // ---------------------------------------------------------------------------

  describe('pointInPolygon', () => {
    const square = [
      new Vector2(0, 0),
      new Vector2(100, 0),
      new Vector2(100, 100),
      new Vector2(0, 100),
    ];

    it('内部点', () => {
      expect(pointInPolygon(new Vector2(50, 50), square)).toBe(true);
    });

    it('外部点', () => {
      expect(pointInPolygon(new Vector2(150, 50), square)).toBe(false);
    });

    it('边上点（射线法可能不确定）', () => {
      // 边上的行为取决于实现，这里只验证不崩溃
      pointInPolygon(new Vector2(0, 50), square);
    });

    it('三角形内部', () => {
      const tri = [new Vector2(0, 0), new Vector2(100, 0), new Vector2(50, 100)];
      expect(pointInPolygon(new Vector2(50, 30), tri)).toBe(true);
      // (50,90) 仍在三角形内部（底边中点上方）
      expect(pointInPolygon(new Vector2(50, 101), tri)).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // computeAABB
  // ---------------------------------------------------------------------------

  describe('computeAABB', () => {
    it('基本 AABB', () => {
      const pts = [new Vector2(10, 20), new Vector2(50, 80), new Vector2(30, 40)];
      const aabb = computeAABB(pts);
      expect(aabb.x).toBe(10);
      expect(aabb.y).toBe(20);
      expect(aabb.width).toBe(40);
      expect(aabb.height).toBe(60);
    });

    it('单点', () => {
      const aabb = computeAABB([new Vector2(5, 10)]);
      expect(aabb.x).toBe(5);
      expect(aabb.y).toBe(10);
      expect(aabb.width).toBe(0);
      expect(aabb.height).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // obbFromPoints / obbToPoints / obbCenter
  // ---------------------------------------------------------------------------

  describe('OBB', () => {
    const corners = [
      new Vector2(0, 0),
      new Vector2(100, 0),
      new Vector2(100, 50),
      new Vector2(0, 50),
    ];

    it('obbFromPoints 提取参数', () => {
      const obb = obbFromPoints(corners);
      expect(obb.width).toBeCloseTo(100, 5);
      expect(obb.height).toBeCloseTo(50, 5);
      expect(obb.angle).toBeCloseTo(0, 5);
    });

    it('obbCenter 返回中心', () => {
      const c = obbCenter(corners);
      expect(c.x).toBeCloseTo(50, 5);
      expect(c.y).toBeCloseTo(25, 5);
    });

    it('obbToPoints → obbFromPoints 往返', () => {
      const obb = obbFromPoints(corners);
      const pts = obbToPoints(obb);
      expect(pts.length).toBe(4);
      const obb2 = obbFromPoints(pts);
      expect(obb2.width).toBeCloseTo(obb.width, 5);
      expect(obb2.height).toBeCloseTo(obb.height, 5);
    });
  });

  // ---------------------------------------------------------------------------
  // hitTestPolygon / hitTestPoint / hitTestLine
  // ---------------------------------------------------------------------------

  describe('hitTest', () => {
    const square = [
      new Vector2(0, 0),
      new Vector2(100, 0),
      new Vector2(100, 100),
      new Vector2(0, 100),
    ];

    it('hitTestPolygon 内部命中', () => {
      expect(hitTestPolygon(new Vector2(50, 50), square, 5)).toBe(true);
    });

    it('hitTestPolygon 外部未命中', () => {
      expect(hitTestPolygon(new Vector2(200, 200), square, 5)).toBe(false);
    });

    it('hitTestPoint 距离内', () => {
      expect(hitTestPoint(new Vector2(10, 0), new Vector2(0, 0), 15)).toBe(true);
    });

    it('hitTestPoint 距离外', () => {
      expect(hitTestPoint(new Vector2(20, 0), new Vector2(0, 0), 15)).toBe(false);
    });

    it('hitTestLine 线段上', () => {
      expect(hitTestLine(new Vector2(50, 3), new Vector2(0, 0), new Vector2(100, 0), 5)).toBe(true);
    });

    it('hitTestLine 线段外', () => {
      expect(hitTestLine(new Vector2(50, 20), new Vector2(0, 0), new Vector2(100, 0), 5)).toBe(
        false,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // angleBetween
  // ---------------------------------------------------------------------------

  describe('angleBetween', () => {
    // angleBetween(x1,y1,x2,y2) = atan2(y2-y1, x2-x1) = 从点1到点2的角度
    it('水平向右返回 0', () => {
      expect(angleBetween(0, 0, 1, 0)).toBeCloseTo(0, 10);
    });

    it('垂直向下返回 π/2', () => {
      expect(angleBetween(0, 0, 0, 1)).toBeCloseTo(Math.PI / 2, 10);
    });

    it('水平向左返回 π', () => {
      expect(angleBetween(0, 0, -1, 0)).toBeCloseTo(Math.PI, 10);
    });
  });

  describe('minAreaRect', () => {
    const area = (pts: { x: number; y: number }[]) => {
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        sum += a.x * b.y - a.y * b.x;
      }
      return Math.abs(sum) / 2;
    };
    const key = (pts: { x: number; y: number }[]) =>
      pts.map(p => `${p.x.toFixed(6)},${p.y.toFixed(6)}`).sort().join('|');

    it('与 obbToPoints 互逆：拟合回来还是同一个框', () => {
      const source = { cx: 40, cy: 25, width: 60, height: 20, angle: Math.PI / 5 };
      const corners = obbToPoints(source);
      const fit = minAreaRect(corners.map(p => ({ x: p.x, y: p.y })));
      expect(key(fit)).toBe(key(corners));
      expect(area(fit)).toBeCloseTo(source.width * source.height, 6);
    });

    it('斜着的细长矩形贴着物体，不是轴对齐外接框', () => {
      const source = { cx: 50, cy: 50, width: 80, height: 10, angle: Math.PI / 6 };
      const fit = minAreaRect(obbToPoints(source));
      expect(area(fit)).toBeCloseTo(800, 4);
      // 轴对齐外接框会大出三倍多，这就是为什么不能拿 bbox 顶替
      expect(area(fit)).toBeLessThan(1500);
    });

    it('共线与单点退化成外接框，不报错也给得出四角', () => {
      expect(minAreaRect([{ x: 1, y: 1 }])).toHaveLength(4);
      expect(minAreaRect([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toHaveLength(4);
      expect(minAreaRect([])).toHaveLength(0);
    });
  });
});
