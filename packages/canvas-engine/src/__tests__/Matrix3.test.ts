import { describe, it, expect } from 'vitest';
import { Matrix3 } from '../math/Matrix3';
import { Vector2 } from '../math/Vector2';

const EPSILON = 1e-10;

describe('Matrix3', () => {
  // ---------------------------------------------------------------------------
  // 构造
  // ---------------------------------------------------------------------------

  describe('identity', () => {
    it('创建单位矩阵', () => {
      const m = Matrix3.identity();
      const t = m.toCanvasTransform();
      expect(t[0]).toBe(1); // a
      expect(t[1]).toBe(0); // b
      expect(t[2]).toBe(0); // c
      expect(t[3]).toBe(1); // d
      expect(t[4]).toBe(0); // e
      expect(t[5]).toBe(0); // f
    });
  });

  describe('fromTranslation', () => {
    it('创建平移矩阵', () => {
      const m = Matrix3.fromTranslation(10, 20);
      const t = m.getTranslation();
      expect(t.x).toBe(10);
      expect(t.y).toBe(20);
    });
  });

  describe('fromRotation', () => {
    it('创建旋转矩阵（90°）', () => {
      const m = Matrix3.fromRotation(Math.PI / 2);
      const v = m.transform(new Vector2(1, 0));
      expect(v.x).toBeCloseTo(0, 10);
      expect(v.y).toBeCloseTo(1, 10);
    });

    it('创建旋转矩阵（180°）', () => {
      const m = Matrix3.fromRotation(Math.PI);
      const v = m.transform(new Vector2(1, 0));
      expect(v.x).toBeCloseTo(-1, 10);
      expect(v.y).toBeCloseTo(0, 10);
    });
  });

  describe('fromScale', () => {
    it('创建缩放矩阵', () => {
      const m = Matrix3.fromScale(2, 3);
      const v = m.transform(new Vector2(1, 1));
      expect(v.x).toBe(2);
      expect(v.y).toBe(3);
    });
  });

  // ---------------------------------------------------------------------------
  // 链式变换
  // ---------------------------------------------------------------------------

  describe('链式变换', () => {
    it('translate → rotate → scale', () => {
      const m = Matrix3.identity()
        .translate(100, 0)
        .rotate(Math.PI / 2)
        .scale(2, 2);
      // Matrix3 链：S 先应用，R 次之，T 最后
      // (1,0) → scale(2,0) → rotate→(0,2) → translate→(100,2)
      const v = m.transform(new Vector2(1, 0));
      expect(v.x).toBeCloseTo(100, 5);
      expect(v.y).toBeCloseTo(2, 5);
    });

    it('多重平移累加', () => {
      const m = Matrix3.identity().translate(10, 20).translate(30, 40);
      const t = m.getTranslation();
      expect(t.x).toBe(40);
      expect(t.y).toBe(60);
    });
  });

  // ---------------------------------------------------------------------------
  // transform
  // ---------------------------------------------------------------------------

  describe('transform', () => {
    it('单位矩阵不变', () => {
      const m = Matrix3.identity();
      const v = m.transform(new Vector2(5, 10));
      expect(v.x).toBe(5);
      expect(v.y).toBe(10);
    });

    it('平移 + 缩放', () => {
      const m = Matrix3.fromTranslation(10, 20).scale(2, 3);
      const v = m.transform(new Vector2(5, 5));
      expect(v.x).toBe(20); // 5*2 + 10
      expect(v.y).toBe(35); // 5*3 + 20
    });
  });

  // ---------------------------------------------------------------------------
  // invert
  // ---------------------------------------------------------------------------

  describe('invert', () => {
    it('单位矩阵的逆是自身', () => {
      const m = Matrix3.identity();
      const inv = m.invert();
      expect(m.equals(inv)).toBe(true);
    });

    it('平移矩阵的逆', () => {
      const m = Matrix3.fromTranslation(10, 20);
      const inv = m.invert();
      const v = inv.transform(new Vector2(10, 20));
      expect(v.x).toBeCloseTo(0, 10);
      expect(v.y).toBeCloseTo(0, 10);
    });

    it('M × M⁻¹ = I', () => {
      const m = Matrix3.identity().translate(5, 10).rotate(0.5).scale(2, 3);
      const inv = m.invert();
      const result = m.multiply(inv);
      expect(result.getTranslation().x).toBeCloseTo(0, 8);
      expect(result.getTranslation().y).toBeCloseTo(0, 8);
      const s = result.getScale();
      expect(s.x).toBeCloseTo(1, 8);
      expect(s.y).toBeCloseTo(1, 8);
    });
  });

  // ---------------------------------------------------------------------------
  // decompose
  // ---------------------------------------------------------------------------

  describe('decompose', () => {
    it('分解平移 + 旋转 + 缩放', () => {
      const m = Matrix3.identity()
        .translate(100, 200)
        .rotate(Math.PI / 4)
        .scale(2, 3);
      const d = m.decompose();
      expect(d.translation.x).toBeCloseTo(100, 8);
      expect(d.translation.y).toBeCloseTo(200, 8);
      expect(d.rotation).toBeCloseTo(Math.PI / 4, 8);
      expect(d.scale.x).toBeCloseTo(2, 8);
      expect(d.scale.y).toBeCloseTo(3, 8);
    });

    it('纯平移', () => {
      const m = Matrix3.fromTranslation(50, 60);
      const d = m.decompose();
      expect(d.translation.x).toBe(50);
      expect(d.translation.y).toBe(60);
      expect(d.rotation).toBeCloseTo(0, 10);
      expect(d.scale.x).toBeCloseTo(1, 10);
      expect(d.scale.y).toBeCloseTo(1, 10);
    });
  });

  // ---------------------------------------------------------------------------
  // equals / clone
  // ---------------------------------------------------------------------------

  describe('equals', () => {
    it('相同矩阵相等', () => {
      const a = Matrix3.fromTranslation(1, 2);
      const b = Matrix3.fromTranslation(1, 2);
      expect(a.equals(b)).toBe(true);
    });

    it('不同矩阵不等', () => {
      const a = Matrix3.fromTranslation(1, 2);
      const b = Matrix3.fromTranslation(1, 3);
      expect(a.equals(b)).toBe(false);
    });
  });

  describe('clone', () => {
    it('深拷贝', () => {
      const a = Matrix3.fromTranslation(1, 2);
      const b = a.clone();
      expect(a.equals(b)).toBe(true);
      // 修改副本不影响原矩阵
      const c = b.translate(10, 20);
      expect(a.getTranslation().x).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // toCanvasTransform
  // ---------------------------------------------------------------------------

  describe('toCanvasTransform', () => {
    it('返回 [a, b, c, d, e, f] 六元组', () => {
      const m = Matrix3.fromTranslation(10, 20);
      const t = m.toCanvasTransform();
      expect(t).toEqual([1, 0, 0, 1, 10, 20]);
    });
  });
});
