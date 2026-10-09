import type { Command } from './commands/Command';
import type { SceneEvent } from './SceneEvent';

/**
 * UndoRedoManager — 撤销重做管理器
 *
 * 使用 Command Pattern 管理撤销/重做栈。
 * execute() 执行命令并推入 undo 栈，清空 redo 栈。
 * undo() 从 undo 栈弹出并执行 undo，推入 redo 栈。
 * redo() 从 redo 栈弹出并执行 execute，推入 undo 栈。
 *
 * 事件：
 * - `onSceneEvent` — undo/redo 执行后触发，携带命令名称
 * - `onChange`     — 栈内容变化后触发（入栈 / undo / redo / clear）
 */
export class UndoRedoManager {
  private _undoStack: Command[] = [];
  private _redoStack: Command[] = [];
  private _maxSteps: number;

  /** undo/redo 执行后的回调（由 Stage 设置，用于触发 sceneChange 事件） */
  onSceneEvent: ((event: SceneEvent) => void) | null = null;

  /**
   * 栈变更回调。
   *
   * `canUndo` / `canRedo` / `undoDepth` 都是普通 getter，响应式系统追不到它们的变化；
   * 宿主要把撤销可用性投成 ref / computed，就挂在这里收到通知后重读一次
   * （与 `ViewportController.onChange` 同一用法）。每次栈内容变化都会触发。
   */
  onChange: (() => void) | null = null;

  /**
   * 创建撤销重做管理器
   * @param maxSteps 最大撤销步数，默认 100
   */
  constructor(maxSteps = 100) {
    this._maxSteps = maxSteps;
  }

  /**
   * 最大撤销步数
   * 超出时自动丢弃最早的命令
   */
  get maxSteps(): number {
    return this._maxSteps;
  }
  /** 设置最大撤销步数 */
  set maxSteps(val: number) {
    this._maxSteps = val;
  }

  /** 是否可撤销（undo 栈非空） */
  get canUndo(): boolean {
    return this._undoStack.length > 0;
  }

  /** 是否可重做（redo 栈非空） */
  get canRedo(): boolean {
    return this._redoStack.length > 0;
  }

  /** 撤销栈深度（调试用） */
  get undoDepth(): number {
    return this._undoStack.length;
  }

  /** 重做栈深度（调试用） */
  get redoDepth(): number {
    return this._redoStack.length;
  }

  /**
   * 执行命令并推入撤销栈。
   * 执行后清空重做栈。
   */
  execute(cmd: Command): void {
    cmd.execute();
    this._pushUndo(cmd);
  }

  /**
   * 推入撤销栈（不执行）。
   * 用于操作已经由外部完成的场景（如工具已创建形状）。
   */
  pushUndo(cmd: Command): void {
    this._pushUndo(cmd);
  }

  private _pushUndo(cmd: Command): void {
    this._undoStack.push(cmd);
    if (this._undoStack.length > this._maxSteps) {
      this._undoStack.shift();
    }
    this._redoStack.length = 0;
    this._notify();
  }

  /** 通知宿主栈内容已变化 */
  private _notify(): void {
    this.onChange?.();
  }

  /**
   * 撤销最近一次操作。
   * @returns 是否成功撤销
   */
  undo(): boolean {
    const cmd = this._undoStack.pop();
    if (!cmd) return false;
    cmd.undo();
    this._redoStack.push(cmd);
    this.onSceneEvent?.({ type: 'undo', detail: { commandName: cmd.name } });
    this._notify();
    return true;
  }

  /**
   * 重做最近一次撤销的操作。
   * @returns 是否成功重做
   */
  redo(): boolean {
    const cmd = this._redoStack.pop();
    if (!cmd) return false;
    cmd.execute();
    this._undoStack.push(cmd);
    this.onSceneEvent?.({ type: 'redo', detail: { commandName: cmd.name } });
    this._notify();
    return true;
  }

  /**
   * 清空撤销/重做栈
   * 通常在加载新文档或重置场景时调用
   */
  clear(): void {
    this._undoStack.length = 0;
    this._redoStack.length = 0;
    this._notify();
  }

  /** 销毁：清空栈 + 断开回调 */
  destroy(): void {
    this.clear();
    this.onSceneEvent = null;
    this.onChange = null;
  }
}
