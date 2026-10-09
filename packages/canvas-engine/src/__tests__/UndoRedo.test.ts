import { describe, it, expect, vi } from 'vitest';
import { UndoRedoManager } from '../interaction/UndoRedoManager';
import type { Command } from '../interaction/commands/Command';

function mockCommand(name = 'test'): Command & { execCount: number; undoCount: number } {
  const cmd = {
    name,
    execCount: 0,
    undoCount: 0,
    execute() {
      cmd.execCount++;
    },
    undo() {
      cmd.undoCount++;
    },
  };
  return cmd;
}

describe('UndoRedoManager', () => {
  it('初始状态：canUndo/canRedo 为 false', () => {
    const mgr = new UndoRedoManager();
    expect(mgr.canUndo).toBe(false);
    expect(mgr.canRedo).toBe(false);
    expect(mgr.undoDepth).toBe(0);
    expect(mgr.redoDepth).toBe(0);
  });

  it('execute 执行命令并推入 undo 栈', () => {
    const mgr = new UndoRedoManager();
    const cmd = mockCommand();
    mgr.execute(cmd);

    expect(cmd.execCount).toBe(1);
    expect(mgr.canUndo).toBe(true);
    expect(mgr.undoDepth).toBe(1);
    expect(mgr.canRedo).toBe(false);
  });

  it('undo 撤销并推入 redo 栈', () => {
    const mgr = new UndoRedoManager();
    const cmd = mockCommand();
    mgr.execute(cmd);

    expect(mgr.undo()).toBe(true);
    expect(cmd.undoCount).toBe(1);
    expect(mgr.canUndo).toBe(false);
    expect(mgr.canRedo).toBe(true);
    expect(mgr.redoDepth).toBe(1);
  });

  it('redo 重做并推回 undo 栈', () => {
    const mgr = new UndoRedoManager();
    const cmd = mockCommand();
    mgr.execute(cmd);
    mgr.undo();

    expect(mgr.redo()).toBe(true);
    expect(cmd.execCount).toBe(2);
    expect(mgr.canUndo).toBe(true);
    expect(mgr.canRedo).toBe(false);
  });

  it('空栈 undo 返回 false', () => {
    const mgr = new UndoRedoManager();
    expect(mgr.undo()).toBe(false);
  });

  it('空栈 redo 返回 false', () => {
    const mgr = new UndoRedoManager();
    expect(mgr.redo()).toBe(false);
  });

  it('execute 后清空 redo 栈', () => {
    const mgr = new UndoRedoManager();
    const cmd1 = mockCommand('a');
    const cmd2 = mockCommand('b');
    mgr.execute(cmd1);
    mgr.undo();
    expect(mgr.canRedo).toBe(true);

    mgr.execute(cmd2);
    expect(mgr.canRedo).toBe(false);
    expect(mgr.redoDepth).toBe(0);
  });

  it('多次 undo/redo 顺序正确', () => {
    const mgr = new UndoRedoManager();
    const a = mockCommand('a');
    const b = mockCommand('b');
    const c = mockCommand('c');
    mgr.execute(a);
    mgr.execute(b);
    mgr.execute(c);

    // undo 顺序: c, b, a
    mgr.undo();
    expect(c.undoCount).toBe(1);
    mgr.undo();
    expect(b.undoCount).toBe(1);
    mgr.undo();
    expect(a.undoCount).toBe(1);
    expect(mgr.canUndo).toBe(false);

    // redo 顺序: a, b, c
    mgr.redo();
    expect(a.execCount).toBe(2);
    mgr.redo();
    expect(b.execCount).toBe(2);
    mgr.redo();
    expect(c.execCount).toBe(2);
  });

  it('pushUndo 不执行命令，仅推入栈', () => {
    const mgr = new UndoRedoManager();
    const cmd = mockCommand();
    mgr.pushUndo(cmd);

    expect(cmd.execCount).toBe(0); // 未执行
    expect(mgr.canUndo).toBe(true);
    expect(mgr.undoDepth).toBe(1);
  });

  it('pushUndo 后 undo 调用 cmd.undo', () => {
    const mgr = new UndoRedoManager();
    const cmd = mockCommand();
    mgr.pushUndo(cmd);
    mgr.undo();

    expect(cmd.undoCount).toBe(1);
    expect(mgr.canRedo).toBe(true);
  });

  it('clear 清空所有栈', () => {
    const mgr = new UndoRedoManager();
    mgr.execute(mockCommand());
    mgr.execute(mockCommand());
    mgr.undo();

    mgr.clear();
    expect(mgr.canUndo).toBe(false);
    expect(mgr.canRedo).toBe(false);
    expect(mgr.undoDepth).toBe(0);
    expect(mgr.redoDepth).toBe(0);
  });

  it('栈深度限制（maxSteps）', () => {
    const mgr = new UndoRedoManager(3);
    for (let i = 0; i < 5; i++) {
      mgr.execute(mockCommand(`cmd-${i}`));
    }
    expect(mgr.undoDepth).toBe(3);

    // 最早的两个被丢弃
    const undone: string[] = [];
    while (mgr.canUndo) {
      const cmd = mockCommand();
      mgr.undo();
      undone.push(cmd.name);
    }
    expect(undone).toHaveLength(3);
  });

  it('maxSteps 可动态修改', () => {
    const mgr = new UndoRedoManager(100);
    mgr.maxSteps = 2;
    for (let i = 0; i < 5; i++) mgr.execute(mockCommand());
    expect(mgr.undoDepth).toBe(2);
  });
});
