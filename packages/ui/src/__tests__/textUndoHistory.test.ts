import { describe, expect, it } from 'vitest';
import { createTextUndoHistory, type TextUndoStep } from '../textUndoHistory';

function step(value: string): TextUndoStep {
  return { value, start: value.length, end: value.length };
}

/** 按「一字符一步」推进，空格用 break 收口 */
function typeIn(text: string) {
  const h = createTextUndoHistory(step(''));
  let acc = '';
  for (const c of text) {
    acc += c;
    h.push(step(acc), /\s/.test(c) ? 'break' : 'typing');
  }
  return h;
}

describe('createTextUndoHistory', () => {
  it('撤销与重做按步来回', () => {
    const h = createTextUndoHistory(step(''));
    h.push(step('a'), 'step');
    h.push(step('ab'), 'step');

    expect(h.undo()?.value).toBe('a');
    expect(h.undo()?.value).toBe('');
    expect(h.undo()).toBeNull();
    expect(h.redo()?.value).toBe('a');
    expect(h.redo()?.value).toBe('ab');
    expect(h.redo()).toBeNull();
  });

  it('连续键入并成一步，一整段不拆', () => {
    const h = typeIn('ab');

    expect(h.current().value).toBe('ab');
    expect(h.undo()?.value).toBe('');
    expect(h.undo()).toBeNull();
  });

  it('一个词只占一步，退一次退掉一个词', () => {
    const h = typeIn('hello world foo');

    expect(h.undo()?.value).toBe('hello world ');
    expect(h.undo()?.value).toBe('hello ');
    expect(h.undo()?.value).toBe('');
    expect(h.undo()).toBeNull();
  });

  it('step 另起一步，不并进上一步', () => {
    const h = createTextUndoHistory(step(''));
    h.push(step('a'), 'typing');
    h.push(step('ab'), 'step');
    h.push(step('abc'), 'typing');

    expect(h.undo()?.value).toBe('ab');
    expect(h.undo()?.value).toBe('a');
  });

  it('撤销之后再敲，重做的尾巴丢掉', () => {
    const h = typeIn('ab');
    h.undo();
    h.push(step('ax'), 'typing');

    expect(h.current().value).toBe('ax');
    expect(h.redo()).toBeNull();
  });

  it('超出上限时丢最老的，栈不许无界长', () => {
    const h = createTextUndoHistory(step(''));
    for (let i = 0; i < 250; i++) h.push(step(String(i)), 'step');

    let n = 0;
    while (h.undo()) n += 1;
    expect(n).toBeLessThanOrEqual(200);
    expect(n).toBeGreaterThan(150);
  });

  it('reset 之后旧历史一笔勾销', () => {
    const h = typeIn('a');
    h.reset(step('brand new'));

    expect(h.current().value).toBe('brand new');
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it('撤销到头就停在起点，不会退成空', () => {
    const h = createTextUndoHistory(step('起点'));
    h.push(step('起点。'), 'break');

    expect(h.undo()?.value).toBe('起点');
    expect(h.undo()).toBeNull();
    expect(h.current().value).toBe('起点');
  });
});
