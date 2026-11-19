import { describe, expect, it } from 'vitest';
import { keypointSlot, withSlotPositions } from '../keypointLayout';

describe('keypointSlot', () => {
  it('圈上均分，点与点之间不重合', () => {
    const n = 6;
    const pts = Array.from({ length: n }, (_, i) => keypointSlot(i, n));
    // 都在圈上，围着中心
    for (const p of pts) {
      expect(Math.hypot(p.x - 0.5, p.y - 0.5)).toBeCloseTo(0.26, 5);
    }
    // 两两不撞在一起
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const d = Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y);
        expect(d, `${i} 与 ${j}`).toBeGreaterThan(0.1);
      }
    }
  });

  it('第一个点在正上方，顺时针往下排', () => {
    const a = keypointSlot(0, 4);
    expect(a.x).toBeCloseTo(0.5, 5);
    expect(a.y).toBeCloseTo(0.24, 5);
    const b = keypointSlot(1, 4);
    expect(b.x).toBeGreaterThan(0.5);
    expect(b.y).toBeCloseTo(0.5, 5);
  });

  it('坐标落在 0~1 之间', () => {
    for (let n = 1; n <= 12; n++) {
      for (let i = 0; i < n; i++) {
        const p = keypointSlot(i, n);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('withSlotPositions', () => {
  it('没有坐标的补摆位，有坐标的原样留着', () => {
    const out = withSlotPositions([
      { name: 'a', color: '#fff' },
      { name: 'b', color: '#000', x: 0.11, y: 0.22 },
    ]);

    // 用户拖过的是他说了算，摆位只兜「还没摆」的
    expect(out[1]).toEqual({ name: 'b', color: '#000', x: 0.11, y: 0.22 });
    expect(out[0]!.x).toBeCloseTo(0.5, 5);
    expect(out[0]!.y).toBeCloseTo(0.24, 5);
  });

  it('补过之后不再是一坨', () => {
    const out = withSlotPositions([
      { name: 'a', color: '#fff' },
      { name: 'b', color: '#000' },
      { name: 'c', color: '#111' },
    ]);
    const first = out[0]!;
    for (const k of out.slice(1)) {
      expect(Math.hypot((k.x ?? 0) - (first.x ?? 0), (k.y ?? 0) - (first.y ?? 0))).toBeGreaterThan(
        0.1,
      );
    }
  });

  it('只补了 x 的也算没摆完，整体重摆', () => {
    const out = withSlotPositions([{ name: 'a', color: '#fff', x: 0.9 }]);
    expect(out[0]!.y).toBeCloseTo(0.24, 5);
    // x 有值但 y 没有，两个都要补齐才对得上，所以整条按摆位走
    expect(out[0]!.x).toBeCloseTo(0.5, 5);
  });
});
