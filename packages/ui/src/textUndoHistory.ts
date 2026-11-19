/** 一步：值加选区 */
export interface TextUndoStep {
  value: string;
  start: number;
  end: number;
}

/**
 * 一次编辑的种类，决定要不要并进当前这一步。
 *
 * - `insert` 敲字，连着敲的并成一步
 * - `delete` 删字，连着删的并成一步
 * - `step`   粘贴、剪切、选中替换、组字：各占一步
 *
 * 插入与删除不互相并：先敲一段再删一段，撤两次要各退各的。
 */
export type TextUndoKind = 'insert' | 'delete' | 'step';

export interface TextUndoHistory {
  push(step: TextUndoStep, kind: TextUndoKind): void;
  /** 收口：接下来的编辑另起一步。词边界、任何打断都调它 */
  close(): void;
  /** 撤到上一步，返回该落到输入框上的那一步；没得撤返回 null */
  undo(): TextUndoStep | null;
  /** 重做到下一步，同上 */
  redo(): TextUndoStep | null;
  /** 当前这一步 */
  current(): TextUndoStep;
  /** 整份换成新起点，历史丢掉 */
  reset(step: TextUndoStep): void;
}

/**
 * 一个框最多留这么多步。
 *
 * 浏览器那边基本不设上限，这里要自己控内存：每一步存的是整份值，
 * 不是差量。500 步对搜索框、说话框这类短输入绰绰有余 —— 按词并步之后
 * 500 步约合几百个词，而这些框每次发送/清空都会整栈重置。
 */
const MAX_STEPS = 500;

/**
 * 一个输入框自己的撤销历史。
 *
 * 浏览器的原生撤销不是按框隔离的：页面上有两个输入框时，在这个框里按 Ctrl+Z
 * 可能撤掉另一个框里刚打的字。这里一框一份，谁也抢不走谁的。
 *
 * 只是「值 + 选区」的栈，不碰 DOM、不碰事件，好测。
 */
export function createTextUndoHistory(initial: TextUndoStep): TextUndoHistory {
  let steps: TextUndoStep[] = [initial];
  let cursor = 0;
  /** 当前这一步是哪一类编辑开的，`null` 表示已经收口 */
  let open: TextUndoKind | null = null;

  function push(step: TextUndoStep, kind: TextUndoKind) {
    if (kind !== 'step' && open === kind) {
      steps[cursor] = step;
    } else {
      steps = steps.slice(0, cursor + 1);
      steps.push(step);
      cursor = steps.length - 1;
      if (steps.length > MAX_STEPS) {
        steps.shift();
        cursor -= 1;
      }
    }
    open = kind === 'step' ? null : kind;
  }

  function close() {
    open = null;
  }

  function undo() {
    if (cursor <= 0) return null;
    cursor -= 1;
    open = null;
    return steps[cursor]!;
  }

  function redo() {
    if (cursor >= steps.length - 1) return null;
    cursor += 1;
    open = null;
    return steps[cursor]!;
  }

  return {
    push,
    close,
    undo,
    redo,
    current: () => steps[cursor]!,
    reset(step) {
      steps = [step];
      cursor = 0;
      open = null;
    },
  };
}
