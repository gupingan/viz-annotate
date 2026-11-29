import { describe, expect, it } from 'vitest';
import { easeOutCubic, lerpView, stepViewport, type View } from '../cameraTween';

/** 与 ViewportController 同一套换算：绕锚点缩放保持该屏幕点的世界坐标不变 */
function fakeViewport(init: View) {
  const s = { ...init };
  return {
    get state(): View {
      return { scale: s.scale, offsetX: s.offsetX, offsetY: s.offsetY };
    },
    zoom(factor: number, x: number, y: number) {
      const next = s.scale * factor;
      const ratio = next / s.scale;
      s.offsetX = x - (x - s.offsetX) * ratio;
      s.offsetY = y - (y - s.offsetY) * ratio;
      s.scale = next;
    },
    pan(dx: number, dy: number) {
      s.offsetX += dx;
      s.offsetY += dy;
    },
  };
}

const near = (a: View, b: View) => {
  expect(a.scale).toBeCloseTo(b.scale, 8);
  expect(a.offsetX).toBeCloseTo(b.offsetX, 6);
  expect(a.offsetY).toBeCloseTo(b.offsetY, 6);
};

describe('cameraTween 的换算', () => {
  it('stepViewport 精确落在目标机位', () => {
    const from: View = { scale: 1, offsetX: 0, offsetY: 0 };
    const to: View = { scale: 2.5, offsetX: -180.5, offsetY: 64 };
    const vp = fakeViewport(from);
    stepViewport(vp, from, to);
    near(vp.state, to);
  });

  it('逆向换算是恒等：先 A→B 再 B→A 回到 A', () => {
    const a: View = { scale: 0.8, offsetX: 120, offsetY: -35 };
    const b: View = { scale: 3.2, offsetX: -440, offsetY: 208 };
    const vp = fakeViewport(a);
    stepViewport(vp, a, b);
    stepViewport(vp, b, a);
    near(vp.state, a);
  });

  it('逐帧插值不累积误差，最后一帧就是目标', () => {
    const from: View = { scale: 1, offsetX: 0, offsetY: 0 };
    const to: View = { scale: 4, offsetX: -321, offsetY: 99 };
    const vp = fakeViewport(from);
    let last = from;
    for (let i = 1; i <= 13; i++) {
      const want = lerpView(from, to, easeOutCubic(i / 13));
      stepViewport(vp, last, want);
      last = want;
    }
    near(vp.state, to);
  });

  it('非法缩放比什么都不做，不写出 NaN 视口', () => {
    const vp = fakeViewport({ scale: 1, offsetX: 0, offsetY: 0 });
    stepViewport(vp, { scale: 0, offsetX: 0, offsetY: 0 }, { scale: 2, offsetX: 1, offsetY: 1 });
    stepViewport(vp, { scale: 1, offsetX: 0, offsetY: 0 }, { scale: NaN, offsetX: 1, offsetY: 1 });
    near(vp.state, { scale: 1, offsetX: 0, offsetY: 0 });
  });

  it('曲线端点归一且单调', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6);
    let prev = -1;
    for (let t = 0; t <= 1; t += 0.05) {
      const v = easeOutCubic(t);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
});
