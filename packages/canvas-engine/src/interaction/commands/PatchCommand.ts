import type { Command } from './Command';

/**
 * PatchCommand — 基于前后状态快照的通用可撤销命令
 *
 * 引擎内置的命令都写死在形状上（Move / Resize / Add / Group…），业务层要撤销
 * 引擎不认识的改动（标注字段、面板编辑、外部数据）时，不必再手写 execute/undo：
 * 继承本类、实现 `_apply` 即可，前后状态的保存与切换由基类负责。
 *
 * 生命周期：
 * - 构造时存下 `before` / `after`
 * - `execute()` → `_apply(after)`（redo 走同一条路）
 * - `undo()`    → `_apply(before)`
 *
 * 连续交互（拖拽数值、滚轮缩放）不要每帧 `execute` 一条命令，
 * 那会把撤销栈塞满几乎一样的快照。正确做法是**先改后记**：
 *
 * @example
 * ```ts
 * const cmd = new SetLineWidthCommand(before);   // 只带 before
 * onDrag(v)  => { apply(v); cmd.captureAfter(v); }   // 拖拽中持续刷新 after
 * onDragEnd  => () => stage.undoManager.pushUndo(cmd);  // 松手一次性入栈
 * ```
 *
 * `pushUndo`（而不是 `execute`）用于改动已经生效的场景，配合 `captureAfter`
 * 就是 `MoveShapeCommand` 那套「按下采集 / 松手入栈」的通用版。
 *
 * @typeParam T 状态快照的类型，通常是 `Partial<Annotation>` 或某个配置对象
 */
export abstract class PatchCommand<T> implements Command {
  /** 命令的可读名称，用于调试和日志输出 */
  readonly name: string;

  /** 改动前的状态（undo 时还原到它） */
  protected _before: T;
  /** 改动后的状态（redo 时应用它） */
  protected _after: T;

  /**
   * 创建前后状态命令
   * @param name 命令的可读名称
   * @param before 改动前状态
   * @param after 改动后状态。连续交互可先传占位值，拖拽结束前用 {@link captureAfter} 刷新
   */
  constructor(name: string, before: T, after: T) {
    this.name = name;
    this._before = before;
    this._after = after;
  }

  /**
   * 应用改动后的状态
   * @remarks 由 execute / redo 调用，多次调用应产生幂等效果
   */
  execute(): void {
    this._apply(this._after);
  }

  /**
   * 还原改动前的状态
   * @remarks 还原后可再次 execute 实现 redo
   */
  undo(): void {
    this._apply(this._before);
  }

  /**
   * 刷新「改动后」状态，不入栈。
   * 供连续交互复用同一条命令：拖拽期间持续调用，松手时再 `pushUndo`。
   * @param after 最新的改动后状态
   */
  captureAfter(after: T): void {
    this._after = after;
  }

  /**
   * 把给定状态应用到目标上
   * @param state 待应用的状态快照
   * @remarks 子类实现。这里才是真正落到形状 / 数据的地方，基类不感知目标是什么
   */
  protected abstract _apply(state: T): void;
}
