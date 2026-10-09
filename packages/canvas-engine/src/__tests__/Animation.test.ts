import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Animation, type AnimationState } from '../animation/Animation';
import { AnimationManager } from '../animation/AnimationManager';
import * as Easings from '../animation/Easings';

// 模拟 requestAnimationFrame（Node.js 环境不可用）
let rafId = 0;
const rafCallbacks = new Map<number, FrameRequestCallback>();

function mockRaf(cb: FrameRequestCallback): number {
  const id = ++rafId;
  rafCallbacks.set(id, cb);
  return id;
}

function mockCaf(id: number): void {
  rafCallbacks.delete(id);
}

function flushRaf(): void {
  const cbs = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const cb of cbs) cb(performance.now());
}

describe('Animation', () => {
  it('初始状态 idle', () => {
    const anim = new Animation({ duration: 100, onUpdate: () => {} });
    expect(anim.state).toBe('idle');
    expect(anim.isRunning).toBe(false);
    expect(anim.isFinished).toBe(false);
  });

  it('start → running', () => {
    const anim = new Animation({ duration: 100, onUpdate: () => {} });
    anim.start();
    expect(anim.state).toBe('running');
    expect(anim.isRunning).toBe(true);
  });

  it('pause → resume', () => {
    const anim = new Animation({ duration: 100, onUpdate: () => {} });
    anim.start();
    anim.pause();
    expect(anim.state).toBe('paused');
    anim.resume();
    expect(anim.state).toBe('running');
  });

  it('stop → stopped（不触发 onComplete）', () => {
    const onComplete = vi.fn();
    const anim = new Animation({ duration: 100, onUpdate: () => {}, onComplete });
    anim.start();
    anim.stop();
    expect(anim.state).toBe('stopped');
    expect(anim.isFinished).toBe(true);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('tick 推进到完成', () => {
    const values: number[] = [];
    const onComplete = vi.fn();
    const anim = new Animation({
      duration: 100,
      onUpdate: p => values.push(p),
      onComplete,
    });

    anim.start();
    const startTime = performance.now();

    // 模拟 50% 进度
    anim.tick(startTime + 50);
    expect(values.length).toBe(1);
    expect(values[0]).toBeCloseTo(0.5, 3);
    expect(anim.state).toBe('running');

    // 模拟 100% 进度
    anim.tick(startTime + 100);
    expect(values.length).toBe(2);
    expect(values[1]).toBeCloseTo(1, 3);
    expect(anim.state).toBe('completed');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('easing 函数生效', () => {
    const values: number[] = [];
    const anim = new Animation({
      duration: 100,
      easing: t => t * t, // easeInQuad
      onUpdate: p => values.push(p),
    });

    anim.start();
    const startTime = performance.now();
    anim.tick(startTime + 50);
    expect(values[0]).toBeCloseTo(0.25, 3); // 0.5² = 0.25
  });
});

describe('Easings', () => {
  it('linear(0.5) = 0.5', () => {
    expect(Easings.linear(0.5)).toBe(0.5);
  });

  it('easeInQuad(0.5) = 0.25', () => {
    expect(Easings.easeInQuad(0.5)).toBeCloseTo(0.25, 10);
  });

  it('easeOutQuad(0.5) = 0.75', () => {
    expect(Easings.easeOutQuad(0.5)).toBeCloseTo(0.75, 10);
  });

  it('easeInOutCubic 边界', () => {
    expect(Easings.easeInOutCubic(0)).toBe(0);
    expect(Easings.easeInOutCubic(1)).toBeCloseTo(1, 10);
    expect(Easings.easeInOutCubic(0.5)).toBeCloseTo(0.5, 10);
  });

  it('easeOutBounce 边界', () => {
    expect(Easings.easeOutBounce(0)).toBe(0);
    expect(Easings.easeOutBounce(1)).toBeCloseTo(1, 5);
  });

  it('easeInElastic 边界', () => {
    expect(Easings.easeInElastic(0)).toBe(0);
    expect(Easings.easeInElastic(1)).toBeCloseTo(1, 5);
  });

  it('easeOutExpo 边界', () => {
    expect(Easings.easeOutExpo(0)).toBe(0);
    expect(Easings.easeOutExpo(1)).toBe(1);
  });
});

describe('AnimationManager', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', mockRaf);
    vi.stubGlobal('cancelAnimationFrame', mockCaf);
    rafCallbacks.clear();
    rafId = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('animate 创建并启动动画', () => {
    const mgr = new AnimationManager();
    const values: number[] = [];
    mgr.animate({ duration: 100, onUpdate: p => values.push(p) });
    expect(mgr.count).toBe(1);
    mgr.destroy();
  });

  it('tween 插值属性', () => {
    const mgr = new AnimationManager();
    const target = { x: 0, y: 0 };
    mgr.tween(target, { x: 100, y: 200 }, 100);

    // 模拟一帧推进
    flushRaf();

    expect(target.x).toBeGreaterThan(0);
    expect(target.y).toBeGreaterThan(0);
    mgr.destroy();
  });

  it('stopAll 停止所有动画', () => {
    const mgr = new AnimationManager();
    mgr.animate({ duration: 1000, onUpdate: () => {} });
    mgr.animate({ duration: 1000, onUpdate: () => {} });
    expect(mgr.count).toBe(2);
    mgr.stopAll();
    expect(mgr.count).toBe(0);
    mgr.destroy();
  });

  it('onFrame 在每帧 tick 后调用', () => {
    const mgr = new AnimationManager();
    const onFrame = vi.fn();
    mgr.onFrame = onFrame;
    mgr.animate({ duration: 100, onUpdate: () => {} });

    flushRaf();
    expect(onFrame).toHaveBeenCalled();
    mgr.destroy();
  });

  it('动画完成后自动清理', () => {
    const mgr = new AnimationManager();
    const onComplete = vi.fn();
    const anim = mgr.animate({ duration: 1, onUpdate: () => {}, onComplete });

    // 推进到完成
    const startTime = performance.now();
    anim.tick(startTime + 10);

    // onFrame 清理后 count 应为 0
    flushRaf();
    expect(mgr.count).toBe(0);
    expect(onComplete).toHaveBeenCalled();
    mgr.destroy();
  });
});
