/**
 * Easings — 常用缓动函数集合
 *
 * 所有函数签名：(t: number) => number，t ∈ [0, 1]
 * elastic、expo、back、bounce 的输出会越过 [0, 1]，消费方不能假定进度有界
 * 来源：Robert Penner 缓动方程
 */
import type { EasingFunction } from '../types';

// ---------------------------------------------------------------------------
// 基础
// ---------------------------------------------------------------------------

/** 线性缓动（无加速无减速） */
export const linear: EasingFunction = t => t;

// ---------------------------------------------------------------------------
// Quadratic (t²)
// ---------------------------------------------------------------------------

/** 二次缓入（t²，慢启动） */
export const easeInQuad: EasingFunction = t => t * t;

/** 二次缓出（t*(2-t)，慢结束） */
export const easeOutQuad: EasingFunction = t => t * (2 - t);

/** 二次缓入缓出 */
export const easeInOutQuad: EasingFunction = t => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t);

// ---------------------------------------------------------------------------
// Cubic (t³)
// ---------------------------------------------------------------------------

/** 三次缓入（t³，慢启动） */
export const easeInCubic: EasingFunction = t => t * t * t;

/** 三次缓出（慢结束） */
export const easeOutCubic: EasingFunction = t => {
  const t1 = t - 1;
  return t1 * t1 * t1 + 1;
};

/** 三次缓入缓出 */
export const easeInOutCubic: EasingFunction = t =>
  t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1;

// ---------------------------------------------------------------------------
// Quartic (t⁴)
// ---------------------------------------------------------------------------

/** 四次缓入（t⁴，慢启动） */
export const easeInQuart: EasingFunction = t => t * t * t * t;

/** 四次缓出（慢结束） */
export const easeOutQuart: EasingFunction = t => {
  const t1 = t - 1;
  return 1 - t1 * t1 * t1 * t1;
};

/** 四次缓入缓出 */
export const easeInOutQuart: EasingFunction = t => {
  const t1 = t - 1;
  return t < 0.5 ? 8 * t * t * t * t : 1 - 8 * t1 * t1 * t1 * t1;
};

// ---------------------------------------------------------------------------
// Exponential (2^t)
// ---------------------------------------------------------------------------

/** 指数缓入（2^t，慢启动） */
export const easeInExpo: EasingFunction = t => (t === 0 ? 0 : Math.pow(2, 10 * (t - 1)));

/** 指数缓出（慢结束） */
export const easeOutExpo: EasingFunction = t => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

/** 指数缓入缓出 */
export const easeInOutExpo: EasingFunction = t => {
  if (t === 0 || t === 1) return t;
  return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
};

// ---------------------------------------------------------------------------
// Elastic (弹簧)
// ---------------------------------------------------------------------------

/** 弹性缓入（弹簧效果，慢启动） */
export const easeInElastic: EasingFunction = t => {
  if (t === 0 || t === 1) return t;
  return -Math.pow(2, 10 * (t - 1)) * Math.sin((t - 1.1) * 5 * Math.PI);
};

/** 弹性缓出（弹簧效果，慢结束） */
export const easeOutElastic: EasingFunction = t => {
  if (t === 0 || t === 1) return t;
  return Math.pow(2, -10 * t) * Math.sin((t - 0.1) * 5 * Math.PI) + 1;
};

// ---------------------------------------------------------------------------
// Bounce (弹跳)
// ---------------------------------------------------------------------------

/** 弹跳缓出（落地弹跳效果） */
export const easeOutBounce: EasingFunction = t => {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
};

/** 弹跳缓入（easeOutBounce 的反转） */
export const easeInBounce: EasingFunction = t => 1 - easeOutBounce(1 - t);

// ---------------------------------------------------------------------------
// Back (回弹)
// ---------------------------------------------------------------------------

const BACK_CONST = 1.70158;

/** 回弹缓入（先回拉再前进） */
export const easeInBack: EasingFunction = t => t * t * ((BACK_CONST + 1) * t - BACK_CONST);

/** 回弹缓出（先超过再回弹） */
export const easeOutBack: EasingFunction = t => {
  const t1 = t - 1;
  return t1 * t1 * ((BACK_CONST + 1) * t1 + BACK_CONST) + 1;
};

/** 回弹缓入缓出 */
export const easeInOutBack: EasingFunction = t => {
  const c = BACK_CONST * 1.525;
  if (t < 0.5) {
    const t2 = t * 2;
    return (t2 * t2 * ((c + 1) * t2 - c)) / 2;
  }
  const t2 = t * 2 - 2;
  return (t2 * t2 * ((c + 1) * t2 + c) + 2) / 2;
};
