/**
 * 视口镜头缓动 —— 只给按钮触发的离散动作，手势一律跟手。
 *
 * 滚轮缩放、拖动平移绝不能走这里：动画会引入延迟，用户会觉得画布跟不上手。
 * 只有「缩放至 X%」「Fit」「100%」这类一次性目标才缓动。
 */

import type { Stage, ViewportController } from '@viz-annotate/canvas-engine';

export type View = { scale: number; offsetX: number; offsetY: number };

/** 节点数超过这个量就把镜头压到 120ms */
const HEAVY_NODES = 2000;
const DURATION = 220;
const DURATION_HEAVY = 120;

/** `1-(1-t)³`，与引擎 Easings.easeOutCubic 同一条曲线，不用为了它依赖引擎 */
export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * 当前视口 → 目标视口 的两步换算。
 *
 * `ViewportController` 没有整位设置的入口，只有 `zoom`（绕某点缩放）与 `pan`。
 * 绕原点缩放的偏移换算是 `off' = off·f`，所以先按 `f = to.scale / from.scale`
 * 缩放，再平移补掉差值，结果精确落到目标位，逐帧重算也不累积误差。
 */
export function stepViewport(
  vp: Pick<ViewportController, 'zoom' | 'pan'>,
  from: View,
  to: View,
): void {
  if (!Number.isFinite(from.scale) || from.scale <= 0 || !Number.isFinite(to.scale)) return;
  const factor = to.scale / from.scale;
  if (factor !== 1) vp.zoom(factor, 0, 0);
  vp.pan(to.offsetX - from.offsetX * factor, to.offsetY - from.offsetY * factor);
}

/** 插值一整段镜头，供缓动循环逐帧调用 */
export function lerpView(from: View, to: View, t: number): View {
  return {
    scale: from.scale + (to.scale - from.scale) * t,
    offsetX: from.offsetX + (to.offsetX - from.offsetX) * t,
    offsetY: from.offsetY + (to.offsetY - from.offsetY) * t,
  };
}

/** 差半个像素以内、缩放差 1e-6 以内就算同一个机位 */
function sameView(a: View, b: View): boolean {
  return (
    Math.abs(b.scale - a.scale) < 1e-6 &&
    Math.abs(b.offsetX - a.offsetX) < 0.5 &&
    Math.abs(b.offsetY - a.offsetY) < 0.5
  );
}

let frame = 0;

function cancel() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

function removeGestureGuard() {
  window.removeEventListener('wheel', onGestureAbort, true);
  window.removeEventListener('pointerdown', onGestureAbort, true);
}

/** 舞台要拆了就先停手：循环里的 `stage.draw()` 不能对着已销毁的舞台跑 */
export function cancelViewportTween(): void {
  cancel();
  removeGestureGuard();
}

function onGestureAbort() {
  // 滚轮、指针按下都算用户接手，动画必须立刻让路
  cancelViewportTween();
}

/**
 * 把镜头缓动到 `measure()` 执行后的视口位。
 *
 * 目标位靠**先真执行一次**再读回来：Fit 的夹取、居中、缩放上下限都只在引擎里算，
 * 在外面重算一遍就成了两份真值。读回来后把视口按回起点，再逐帧插值推过去。
 *
 * @param stage 目标画布
 * @param measure 一次性动作，例如 `() => stage.fitBackground()` 或 `() => vp.zoom(f, x, y)`
 */
export function tweenViewport(stage: Stage, measure: () => void): void {
  const vp = stage.viewport;
  const from = vp.getState();
  measure();
  const to = vp.getState();
  cancel();

  // 没位移就不值得开一帧循环（缩放比已经是 100% 时又点了 100%）
  if (sameView(from, to)) {
    stage.draw();
    return;
  }

  // 按回起点：用同一段换算的逆向量，避免依赖引擎的 setter
  stepViewport(vp, to, from);

  let nodes = 0;
  stage.walk(() => nodes++);
  const duration = nodes > HEAVY_NODES ? DURATION_HEAVY : DURATION;
  const start = performance.now();
  let last = from;

  window.addEventListener('wheel', onGestureAbort, { capture: true, passive: true });
  window.addEventListener('pointerdown', onGestureAbort, { capture: true, passive: true });

  frame = requestAnimationFrame(function step() {
    const t = Math.min(1, (performance.now() - start) / duration);
    const want = lerpView(from, to, easeOutCubic(t));
    stepViewport(vp, last, want);
    last = want;
    stage.draw();
    if (t < 1) {
      frame = requestAnimationFrame(step);
    } else {
      frame = 0;
      removeGestureGuard();
    }
  });
}
