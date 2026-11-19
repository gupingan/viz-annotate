import { describe, expect, it } from 'vitest';
import { createTextUndoHistory, type TextUndoStep } from '../textUndoHistory';

function step(value: string): TextUndoStep {
  return { value, start: value.length, end: value.length };
}

/** 按「一字符一步」敲字，空格收口 */
function typeIn(text: string) {
  const h = createTextUndoHistory(step(''));
  let acc = '';
  for (const c of text) {
    acc += c;
    h.push(step(acc), 'insert');
    if (/\s/.test(c)) h.close();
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

  it('连着敲的字并成一步', () => {
    const h = typeIn('ab');

    expect(h.current().value).toBe('ab');
    expect(h.undo()?.value).toBe('');
  });

  it('一个词一次，退一次退掉一个词', () => {
    const h = typeIn('hello world foo');

    expect(h.undo()?.value).toBe('hello world ');
    expect(h.undo()?.value).toBe('hello ');
    expect(h.undo()?.value).toBe('');
  });

  it('连着删的字也并成一次，删几个一次撤回来', () => {
    const h = createTextUndoHistory(step('hello'));
    for (const value of ['hell', 'hel', 'he']) h.push(step(value), 'delete');

    expect(h.current().value).toBe('he');
    expect(h.undo()?.value).toBe('hello');
    expect(h.undo()).toBeNull();
  });

  it('插入与删除不互相并', () => {
    const h = createTextUndoHistory(step(''));
    h.push(step('abc'), 'insert');
    h.push(step('ab'), 'delete');

    expect(h.undo()?.value).toBe('abc');
    expect(h.undo()?.value).toBe('');
  });

  it('删了几个字再打字，撤两次：字先退掉，删掉的跟着复原', () => {
    const h = createTextUndoHistory(step('hello'));
    // 删 3 个字
    for (const value of ['hell', 'hel', 'he']) h.push(step(value), 'delete');
    // 再打两个字
    h.push(step('hea'), 'insert');
    h.push(step('heax'), 'insert');

    expect(h.current().value).toBe('heax');
    expect(h.undo()?.value).toBe('he');
    expect(h.undo()?.value).toBe('hello');
    expect(h.undo()).toBeNull();
  });

  it('收口之后接着敲另起一步', () => {
    const h = createTextUndoHistory(step(''));
    h.push(step('a'), 'insert');
    h.close();
    h.push(step('ab'), 'insert');

    expect(h.undo()?.value).toBe('a');
  });

  it('撤销之后再敲，重做的尾巴丢掉', () => {
    const h = typeIn('ab');
    h.undo();
    h.push(step('ax'), 'insert');

    expect(h.current().value).toBe('ax');
    expect(h.redo()).toBeNull();
  });

  it('超出上限时丢最老的，栈不许无界长', () => {
    const h = createTextUndoHistory(step(''));
    for (let i = 0; i < 600; i++) h.push(step(String(i)), 'step');

    let n = 0;
    while (h.undo()) n += 1;
    expect(n).toBeLessThanOrEqual(500);
    expect(n).toBeGreaterThan(450);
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
    h.push(step('起点。'), 'insert');

    expect(h.undo()?.value).toBe('起点');
    expect(h.undo()).toBeNull();
    expect(h.current().value).toBe('起点');
  });
});
