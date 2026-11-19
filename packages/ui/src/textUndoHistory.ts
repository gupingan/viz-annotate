/** 一步：值加选区 */
export interface TextUndoStep {
  value: string;
  start: number;
  end: number;
}

/**
 * 一次编辑的种类，决定要不要并进当前这一步。
 *
 * - `typing` 单个词字符：并进去，这一步继续开着
 * - `break`  空格这类词边界：并进去，然后这一步就收口
 * - `step`   删除、粘贴、选中替换：另起一步
 */
export type TextUndoKind = 'typing' | 'break' | 'step';

export interface TextUndoHistory {
  push(step: TextUndoStep, kind: TextUndoKind): void;
  /** 撤到上一步，返回该落到输入框上的那一步；没得撤返回 null */
  undo(): TextUndoStep | null;
  /** 重做到下一步，同上 */
  redo(): TextUndoStep | null;
  /** 当前这一步 */
  current(): TextUndoStep;
  /** 整份换成新起点，历史丢掉 */
  reset(step: TextUndoStep): void;
}

/** 一个框最多留这么多步 */
const MAX_STEPS = 200;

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
  /** 当前这一步还开着：接着敲的字可以并进来 */
  let open = false;

  function push(step: TextUndoStep, kind: TextUndoKind) {
    if (kind !== 'step' && open) {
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
    open = kind === 'typing';
  }

  function undo() {
    if (cursor <= 0) return null;
    cursor -= 1;
    open = false;
    return steps[cursor]!;
  }

  function redo() {
    if (cursor >= steps.length - 1) return null;
    cursor += 1;
    open = false;
    return steps[cursor]!;
  }

  return {
    push,
    undo,
    redo,
    current: () => steps[cursor]!,
    reset(step) {
      steps = [step];
      cursor = 0;
      open = false;
    },
  };
}
