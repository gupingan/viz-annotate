/**
 * AnimationManager — 动画管理器
 *
 * 管理所有运行中的动画，通过 rAF 驱动逐帧推进。
 * 由 Stage 持有，生命周期与 Stage 绑定。
 *
 * 设计原则：
 * - 框架无关：纯 TS，不依赖 Vue/DOM 事件
 * - 按需启动 rAF：有动画时才启动循环，无动画时自动停止
 * - 动画结束后自动清理：completed/stopped 的动画自动从集合移除
 */
import { Animation } from './Animation';
import type { AnimationConfig, EasingFunction } from '../types';

export class AnimationManager {
  private _animations = new Set<Animation>();
  private _rafId = 0;

  /**
   * 每帧 tick 结束后的回调（由 Stage 注入，用于自动重绘）。
   * 所有动画的 onUpdate 执行完毕后调用一次。
   */
  onFrame: (() => void) | null = null;

  // ---------------------------------------------------------------------------
  // 创建动画
  // ---------------------------------------------------------------------------

  /**
   * 创建并启动动画。
   * @param config 动画配置
   * @returns Animation 实例（可用于 pause/stop）
   */
  animate(config: AnimationConfig): Animation {
    const anim = new Animation(config);
    this._animations.add(anim);
    anim.start();
    this._ensureRunning();
    return anim;
  }

  /**
   * 创建 Tween 动画：对对象的属性进行插值。
   *
   * @example
   * ```ts
   * stage.animation.tween(rect, { x: 200, opacity: 0.5 }, 500, Easings.easeOutCubic);
   * ```
   *
   * @param target 要修改的对象（Shape/Node 支持方法式 setter，普通对象直接赋值）
   * @param props 目标属性值
   * @param duration 时长（毫秒）
   * @param easing 缓动函数（默认 linear）
   * @returns Animation 实例
   */
  tween<T extends Record<string, number>>(
    target: T,
    props: Partial<T>,
    duration: number,
    easing?: EasingFunction,
  ): Animation {
    const keys: string[] = [];
    const startValues: number[] = [];
    const endValues: number[] = [];
    const useMethod: boolean[] = [];

    for (const key in props) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
      const val = (target as any)[key];
      const isMethod = typeof val === 'function';
      keys.push(key);
      startValues.push(isMethod ? (target as any)[key]() : val);
      endValues.push(props[key] as number);
      useMethod.push(isMethod);
    }

    return this.animate({
      duration,
      easing,
      onUpdate(progress) {
        for (let i = 0; i < keys.length; i++) {
          const value = startValues[i]! + (endValues[i]! - startValues[i]!) * progress;
          if (useMethod[i]) {
            (target as any)[keys[i]!](value);
          } else {
            (target as any)[keys[i]!] = value;
          }
        }
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 查询
  // ---------------------------------------------------------------------------

  /**
   * 当前运行中的动画数量。
   */
  get count(): number {
    return this._animations.size;
  }

  /**
   * 是否有动画正在运行。
   */
  get isRunning(): boolean {
    return this._animations.size > 0;
  }

  // ---------------------------------------------------------------------------
  // 控制
  // ---------------------------------------------------------------------------

  /**
   * 停止所有运行中的动画。
   * 不会触发动画的 onComplete 回调，并自动停止 rAF 循环。
   */
  stopAll(): void {
    for (const anim of this._animations) {
      anim.stop();
    }
    this._animations.clear();
    this._stopLoop();
  }

  /**
   * 暂停所有运行中的动画。
   * 可通过 {@link resumeAll} 恢复。
   */
  pauseAll(): void {
    for (const anim of this._animations) {
      anim.pause();
    }
  }

  /**
   * 恢复所有已暂停的动画，并重新启动 rAF 循环。
   */
  resumeAll(): void {
    for (const anim of this._animations) {
      anim.resume();
    }
    this._ensureRunning();
  }

  /**
   * 销毁动画管理器。
   * 停止所有动画并释放 rAF 资源。
   */
  destroy(): void {
    this.stopAll();
    this.onFrame = null;
  }

  // ---------------------------------------------------------------------------
  // rAF 循环
  // ---------------------------------------------------------------------------

  /** 确保 rAF 循环在运行 */
  private _ensureRunning(): void {
    if (this._rafId) return;
    this._tick();
  }

  /** 停止 rAF 循环 */
  private _stopLoop(): void {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  /** 逐帧推进 */
  private _tick = (): void => {
    const now = performance.now();
    const finished: Animation[] = [];

    for (const anim of this._animations) {
      if (!anim.tick(now)) {
        finished.push(anim);
      }
    }

    // 清理已完成的动画
    for (const anim of finished) {
      this._animations.delete(anim);
    }

    // 所有动画更新完毕 → 触发一次重绘
    this.onFrame?.();

    // 还有动画在运行 → 继续循环
    if (this._animations.size > 0) {
      this._rafId = requestAnimationFrame(this._tick);
    } else {
      this._rafId = 0;
    }
  };
}
