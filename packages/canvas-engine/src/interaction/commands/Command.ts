/**
 * Command 接口 — 撤销/重做命令模式的核心抽象
 *
 * 所有可撤销操作均实现此接口。引擎通过统一的 execute/undo 调用
 * 支持多级撤销重做（Undo/Redo）。
 *
 * @remarks
 * 命令对象通常是不可变的（构造时捕获快照），确保 undo 后再 execute 能精确还原。
 */
export interface Command {
  /**
   * 命令的可读名称，用于调试和日志输出
   * @example 'move', 'resize', 'add-shape'
   */
  readonly name: string;

  /**
   * 执行命令，将操作应用到画布上
   * @remarks 可多次调用（redo 场景），多次调用应产生幂等效果
   */
  execute(): void;

  /**
   * 撤销命令，将画布恢复到 execute 之前的状态
   * @remarks 调用 undo 后可再次调用 execute 实现 redo
   */
  undo(): void;
}

/**
 * BatchCommand — 批量命令容器
 *
 * 将多个子命令组合为一个原子操作，常用于多选移动、批量删除等场景。
 * - execute: 按子命令数组顺序依次执行
 * - undo:    按子命令数组逆序依次撤销，保证状态正确还原
 *
 * @example
 * ```ts
 * const batch = new BatchCommand('multi-move', [cmd1, cmd2, cmd3]);
 * batch.execute(); // 依次执行 cmd1 → cmd2 → cmd3
 * batch.undo();    // 依次撤销 cmd3 → cmd2 → cmd1
 * ```
 */
export class BatchCommand implements Command {
  /** 批量命令的可读名称 */
  readonly name: string;
  private _commands: Command[];

  /**
   * 创建批量命令
   * @param name - 批量命令的可读名称
   * @param commands - 子命令数组，execute 按此顺序执行，undo 按逆序撤销
   */
  constructor(name: string, commands: Command[]) {
    this.name = name;
    this._commands = commands;
  }

  /**
   * 按顺序执行所有子命令
   * @remarks 子命令按数组索引从小到大依次执行
   */
  execute(): void {
    for (const cmd of this._commands) cmd.execute();
  }

  /**
   * 按逆序撤销所有子命令
   * @remarks 从最后一个子命令开始逆序撤销，确保状态正确回滚
   */
  undo(): void {
    for (let i = this._commands.length - 1; i >= 0; i--) {
      this._commands[i]!.undo();
    }
  }
}
