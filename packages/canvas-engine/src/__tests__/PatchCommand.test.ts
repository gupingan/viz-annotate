import { describe, it, expect, vi } from 'vitest';
import { PatchCommand } from '../interaction/commands/PatchCommand';
import { BatchCommand } from '../interaction/commands/Command';
import { UndoRedoManager } from '../interaction/UndoRedoManager';

/**
 * 业务层扩展命令的契约。
 *
 * 引擎内置命令写死在形状上；业务要撤销引擎不认识的改动（标注字段、面板编辑）时
 * 继承 {@link PatchCommand} 即可，不必手写 execute/undo。
 * 这里锁住它的前后状态语义、连续交互的 captureAfter 用法，
 * 以及 UndoRedoManager.onChange —— 宿主做响应式投影就靠它。
 */

/** 最小实现：把状态写进一个普通对象，用来观察 apply 收到了什么 */
class SetState extends PatchCommand<Record<string, unknown>> {
  readonly applied: Record<string, unknown>[] = [];

  constructor(before: Record<string, unknown>, after: Record<string, unknown>) {
    super('set-state', before, after);
  }

  protected _apply(state: Record<string, unknown>): void {
    this.applied.push(state);
  }
}

describe('PatchCommand：前后状态快照', () => {
  it('execute 应用 after，undo 还原 before', () => {
    const cmd = new SetState({ v: 1 }, { v: 2 });

    cmd.execute();
    expect(cmd.applied).toEqual([{ v: 2 }]);

    cmd.undo();
    expect(cmd.applied).toEqual([{ v: 2 }, { v: 1 }]);
  });

  it('redo 走 execute 同一条路，结果一致', () => {
    const cmd = new SetState({ v: 1 }, { v: 2 });
    cmd.execute();
    cmd.undo();
    cmd.execute();
    expect(cmd.applied.at(-1)).toEqual({ v: 2 });
    expect(cmd.applied).toHaveLength(3);
  });

  it('captureAfter 只刷新「之后」状态，不动「之前」', () => {
    const cmd = new SetState({ v: 1 }, { v: 0 });
    cmd.captureAfter({ v: 5 });

    cmd.execute();
    cmd.undo();

    expect(cmd.applied).toEqual([{ v: 5 }, { v: 1 }]);
  });

  it('name 保留构造时的可读名称', () => {
    expect(new SetState({}, {}).name).toBe('set-state');
  });
});

describe('PatchCommand：连续交互（拖拽数值）', () => {
  /** 模拟「按下采集 before → 拖拽刷新 after → 松手一次性入栈」 */
  function dragSession(mgr: UndoRedoManager, from: number, steps: number[]) {
    const cmd = new SetState({ v: from }, { v: from });
    for (const v of steps) cmd.captureAfter({ v });
    mgr.pushUndo(cmd);
    return cmd;
  }

  it('整段拖拽只占一步撤销，而不是每帧一步', () => {
    const mgr = new UndoRedoManager();
    dragSession(mgr, 10, [11, 12, 13, 14]);

    expect(mgr.undoDepth).toBe(1);
    mgr.undo();
    // 一次 undo 回到拖拽开始前，不是回退一格滚轮
    expect(mgr.canUndo).toBe(false);
    mgr.redo();
    expect(mgr.undoDepth).toBe(1);
  });

  it('pushUndo 不执行命令 —— 改动已经生效，只登记反操作', () => {
    const mgr = new UndoRedoManager();
    const cmd = new SetState({ v: 1 }, { v: 2 });

    mgr.pushUndo(cmd);
    expect(cmd.applied).toEqual([]);

    mgr.undo();
    expect(cmd.applied).toEqual([{ v: 1 }]);
  });

  it('execute 会执行命令并入栈', () => {
    const mgr = new UndoRedoManager();
    const cmd = new SetState({ v: 1 }, { v: 2 });

    mgr.execute(cmd);
    expect(cmd.applied).toEqual([{ v: 2 }]);
    expect(mgr.undoDepth).toBe(1);
  });
});

describe('BatchCommand：与 PatchCommand 组合', () => {
  it('execute 正序、undo 逆序', () => {
    const log: string[] = [];
    const mk = (id: string) => {
      class One extends PatchCommand<string> {
        constructor(before: string, after: string) {
          super(id, before, after);
        }
        protected _apply(state: string): void {
          log.push(`${id}:${state}`);
        }
      }
      return new One('off', 'on');
    };

    const batch = new BatchCommand('three', [mk('a'), mk('b'), mk('c')]);
    batch.execute();
    expect(log).toEqual(['a:on', 'b:on', 'c:on']);

    log.length = 0;
    batch.undo();
    expect(log).toEqual(['c:off', 'b:off', 'a:off']);
  });
});

describe('UndoRedoManager.onChange：栈变更通知', () => {
  it('入栈 / undo / redo / clear 各触发一次', () => {
    const mgr = new UndoRedoManager();
    const onChange = vi.fn();
    mgr.onChange = onChange;

    mgr.execute(new SetState({ v: 1 }, { v: 2 }));
    expect(onChange).toHaveBeenCalledTimes(1);

    mgr.undo();
    expect(onChange).toHaveBeenCalledTimes(2);

    mgr.redo();
    expect(onChange).toHaveBeenCalledTimes(3);

    mgr.clear();
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('栈里没东西时 undo/redo 不通知', () => {
    const mgr = new UndoRedoManager();
    const onChange = vi.fn();
    mgr.onChange = onChange;

    expect(mgr.undo()).toBe(false);
    expect(mgr.redo()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('宿主可以照通知重读 canUndo / canRedo —— 它们是普通 getter', () => {
    const mgr = new UndoRedoManager();
    const seen: Array<[boolean, boolean]> = [];
    mgr.onChange = () => seen.push([mgr.canUndo, mgr.canRedo]);

    mgr.execute(new SetState({}, {}));
    mgr.execute(new SetState({}, {}));
    mgr.undo();

    expect(seen).toEqual([
      [true, false],
      [true, false],
      [true, true],
    ]);
  });

  it('destroy 断开回调，之后不再触发', () => {
    const mgr = new UndoRedoManager();
    const onChange = vi.fn();
    mgr.onChange = onChange;

    mgr.destroy();
    expect(onChange).toHaveBeenCalledTimes(1); // destroy 里的 clear

    mgr.execute(new SetState({}, {}));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(mgr.onChange).toBeNull();
  });
});
