import { describe, it, expect } from 'vitest';
import { virtualWindow, virtualScrollTop } from '../useVirtualRange';

/**
 * 虚拟窗口的边界 —— 这类组件最常见的 bug 就是差一：
 * 「滚到底少一行」「往上滚露白」，肉眼很难每次都发现，所以钉成用例。
 */

const ROW = 40;

describe('virtualWindow（定高虚拟列表的渲染窗口）', () => {
  it('顶部：从 0 开始，上下各留出 overscan', () => {
    const w = virtualWindow(1000, 0, 200, ROW, 5);
    expect(w.first).toBe(0);
    // 视口 200 / 行高 40 = 5 行，加上下各 5 行
    expect(w.last).toBe(15);
  });

  it('中部滚动：起点跟着滚动位置走，仍然留 overscan', () => {
    const w = virtualWindow(1000, 4000, 200, ROW, 5);
    expect(w.first).toBe(100 - 5); // 4000 / 40 = 第 100 行
    expect(w.last).toBe(95 + 5 + 5 * 2); // 视口 5 行 + 上下各 5 行
  });

  it('滚到底：最后一行必须在窗口里，且不越界', () => {
    const count = 1000;
    const w = virtualWindow(count, 1000 * ROW, 200, ROW, 5);
    expect(w.last).toBe(count);
    expect(w.first).toBeLessThan(count);
  });

  it('空列表渲染零行', () => {
    const w = virtualWindow(0, 0, 200, ROW, 5);
    expect(w.first).toBe(0);
    expect(w.last).toBe(0);
  });

  it('列表比视口矮：一次全渲染，不重复也不留空', () => {
    const w = virtualWindow(3, 0, 200, ROW, 5);
    expect(w.first).toBe(0);
    expect(w.last).toBe(3);
  });

  it('整除滚动位置不掉行', () => {
    // 正好停在行边界上时，该行必须出现在窗口里
    const w = virtualWindow(1000, 40 * 7, 200, ROW, 0);
    expect(w.first).toBe(7);
  });

  it('overscan 为 0 时只渲染视口内的行', () => {
    const w = virtualWindow(1000, 0, 200, ROW, 0);
    expect(w.first).toBe(0);
    expect(w.last).toBe(5);
  });
});

describe('virtualScrollTop（定位到某一行）', () => {
  const VIEW = 200;
  const SCROLL = 1000 * ROW; // 1000 行

  it('中间：目标行落在视口中间', () => {
    const top = virtualScrollTop(100, ROW, VIEW, SCROLL);
    // 100 行 = 4000；视口 200，中间对齐后行顶应在 4000 - (200-40)/2
    expect(top).toBe(4000 - (VIEW - ROW) / 2);
  });

  it('目标行在渲染窗口外也能定位 —— 这是进项目时列表停在开头的根因', () => {
    // 第 300 行远在视口外，虚拟列表根本不渲染它的 DOM，
    // 所以定位只能靠算，不能靠元素
    const top = virtualScrollTop(300, ROW, VIEW, SCROLL);
    expect(top).toBeGreaterThan(0);
    // 定位后那一行必须真的落进视口
    expect(top / ROW).toBeLessThanOrEqual(300);
    expect((top + VIEW) / ROW).toBeGreaterThanOrEqual(300);
  });

  it('顶部：不滚成负数', () => {
    expect(virtualScrollTop(0, ROW, VIEW, SCROLL)).toBe(0);
  });

  it('底部：夹到可滚范围的上限，最后一行仍在视口里', () => {
    const top = virtualScrollTop(999, ROW, VIEW, SCROLL);
    expect(top).toBe(SCROLL - VIEW);
  });

  it('列表比视口矮：不需要滚', () => {
    expect(virtualScrollTop(2, ROW, VIEW, 3 * ROW)).toBe(0);
  });

  it('行高或视口高度还没量到时不炸，也不给负数', () => {
    // 行高没量到就退化成 1px，算出来夹回 0
    expect(virtualScrollTop(50, 0, VIEW, SCROLL)).toBe(0);
    // 视口没量到没法居中，只能把目标行顶到最上面
    expect(virtualScrollTop(50, ROW, 0, SCROLL)).toBe(50 * ROW);
  });

  it('下标越界夹到有效范围', () => {
    expect(virtualScrollTop(-10, ROW, VIEW, SCROLL)).toBe(0);
    expect(virtualScrollTop(99999, ROW, VIEW, SCROLL)).toBe(SCROLL - VIEW);
  });
});
