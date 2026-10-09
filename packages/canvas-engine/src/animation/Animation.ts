/**
 * Animation — 单个动画实例
 *
 * 管理一次动画的完整生命周期：
 * start → running → completed / stopped
 *
 * 由 AnimationManager 创建和驱动，不直接使用 rAF。
 */
import type { EasingFunction, AnimationConfig } from '../types';

export type AnimationState = 'idle' | 'running' | 'paused' | 'completed' | 'stopped';

export class Animation {
  /** 动画状态 */
  private _state: AnimationState = 'idle';

  /** 动画时长（毫秒） */
  readonly duration: number;
  /** 缓动函数 */
  readonly easing: EasingFunction;
  /** 每帧回调 */
  readonly onUpdate: (progress: number) => void;
  /** 完成回调 */
  readonly onComplete?: () => void;

  /** 动画开始时间戳（performance.now） */
  private _startTime = 0;
  /** 暂停时已运行时长 */
  private _elapsedAtPause = 0;

  /**
   * 创建动画实例。
   *
   * @param config - 动画配置，包含时长、缓动函数、每帧回调和完成回调
   */
  constructor(config: AnimationConfig) {
    this.duration = config.duration;
    this.easing = config.easing ?? ((t: number) => t);
    this.onUpdate = config.onUpdate;
    this.onComplete = config.onComplete;
  }

  // ---------------------------------------------------------------------------
  // 查询
  // ---------------------------------------------------------------------------

  /**
   * 获取当前动画状态。
   * 可能的值：idle、running、paused、completed、stopped
   */
  get state(): AnimationState {
    return this._state;
  }

  /**
   * 动画是否正在运行。
   */
  get isRunning(): boolean {
    return this._state === 'running';
  }

  /**
   * 动画是否已结束（completed 或 stopped）。
   */
  get isFinished(): boolean {
    return this._state === 'completed' || this._state === 'stopped';
  }

  // ---------------------------------------------------------------------------
  // 控制
  // ---------------------------------------------------------------------------

  /**
   * 启动动画，将状态设为 running。
   * @returns 当前动画实例（支持链式调用）
   */
  start(): this {
    if (this._state === 'running') return this;
    this._state = 'running';
    this._startTime = performance.now();
    this._elapsedAtPause = 0;
    return this;
  }

  /**
   * 暂停动画，保留已运行的时长。
   * @returns 当前动画实例（支持链式调用）
   */
  pause(): this {
    if (this._state !== 'running') return this;
    this._state = 'paused';
    this._elapsedAtPause = performance.now() - this._startTime;
    return this;
  }

  /**
   * 恢复已暂停的动画。
   * @returns 当前动画实例（支持链式调用）
   */
  resume(): this {
    if (this._state !== 'paused') return this;
    this._state = 'running';
    this._startTime = performance.now() - this._elapsedAtPause;
    return this;
  }

  /**
   * 停止动画（不触发 onComplete 回调）。
   * @returns 当前动画实例（支持链式调用）
   */
  stop(): this {
    if (this.isFinished) return this;
    this._state = 'stopped';
    return this;
  }

  // ---------------------------------------------------------------------------
  // 内部驱动（由 AnimationManager 调用）
  // ---------------------------------------------------------------------------

  /**
   * 推进一帧。
   * @param now 当前时间戳（performance.now()）
   * @returns true = 动画仍在运行，false = 已完成
   */
  tick(now: number): boolean {
    if (this._state !== 'running') return false;

    const elapsed = now - this._startTime;
    const rawProgress = Math.min(elapsed / this.duration, 1);
    const easedProgress = this.easing(rawProgress);

    this.onUpdate(easedProgress);

    if (rawProgress >= 1) {
      this._state = 'completed';
      this.onComplete?.();
      return false;
    }

    return true;
  }
}
