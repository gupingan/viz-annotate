import { describe, it, expect } from 'vitest';
import { ViewportController } from '../interaction/ViewportController';
import { Vector2 } from '../math/Vector2';

/**
 * ViewportController 的变更通知契约。
 *
 * 为什么值得单独锁一条：`useCanvasEngine` 把 `onChange` 接过来做视口的响应式投影，
 * 供工具栏的缩放率读数等 UI 使用。漏掉任何一处 `_notify()` 都不会报错，
 * 只会让读数静止不动 —— 正是「滚轮缩放了但缩放率不变、鼠标一动才跳」那个 bug。
 */
describe('ViewportController onChange 通知', () => {
  function watching() {
    const vp = new ViewportController();
    let calls = 0;
    vp.onChange = () => calls++;
    return { vp, calls: () => calls };
  }

  it('pan 触发通知', () => {
    const { vp, calls } = watching();
    vp.pan(10, 5);
    expect(calls()).toBe(1);
  });

  it('zoomAt 触发通知（滚轮缩放走这条）', () => {
    const { vp, calls } = watching();
    vp.zoomAt(Vector2.from({ x: 100, y: 100 }), 1.5);
    expect(calls()).toBe(1);
    expect(vp.scale).toBeCloseTo(1.5);
  });

  it('zoom / fitToRect / resetToCenter 各自触发通知', () => {
    const { vp, calls } = watching();
    vp.zoom(2, 800, 600);
    vp.fitToRect({ x: 0, y: 0, width: 400, height: 300 }, 800, 600);
    vp.resetToCenter(Vector2.from({ x: 0, y: 0 }), 800, 600);
    expect(calls()).toBe(3);
  });

  it('每一次通知之后 getState 都是最新值 —— 响应式投影读的就是它', () => {
    const vp = new ViewportController();
    const seen: number[] = [];
    vp.onChange = () => seen.push(vp.getState().scale);

    vp.zoomAt(Vector2.from({ x: 0, y: 0 }), 2);
    vp.zoomAt(Vector2.from({ x: 0, y: 0 }), 2);

    expect(seen).toEqual([2, 4]);
    expect(vp.getState().scale).toBe(4);
  });
});
